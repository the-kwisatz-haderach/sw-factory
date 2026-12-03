// The automated review's entrypoint (docs/factory-design.md §8, ADR 0001):
// prepares the review context, then runs the agent session in a sandbox. It
// replaces review.yml's context and agent steps; the triggers, the gate, the
// ruled-SHA skip, concurrency, the timeouts, posting and `report-failure`
// stay in the workflow, which alone can see them.
//
// Usage:
//   tsx src/review/main.ts
//     In review.yml's review job, from the PR head's checkout. Reads FACTORY,
//     PR_NUMBER, HEAD_SHA, HEAD_REF, BASE_REF, BASE_TIP, RUNNER_TEMP and
//     CLAUDE_CODE_OAUTH_TOKEN; GH_TOKEN for gh's reads. Sets the `ticket`
//     step output and TICKET for later steps, leaves the agent's two files in
//     .factory-out/, diff-lines.tsv in $RUNNER_TEMP/verdict/ and the
//     transcript at $RUNNER_TEMP/<TRANSCRIPT_FILE>. Exits 1 if
//     the context can't be prepared or the session fails.
//   tsx src/review/main.ts --dry-run --repo <local clone> --pr <n>
//     On the owner's Mac (seatbelt, macOS 14+), under their gh login and with
//     CLAUDE_CODE_OAUTH_TOKEN exported. Reviews the PR's head in a scratch
//     worktree of the clone and prints the verdict and the review. It only
//     reads GitHub: nothing is posted and no status is set.
import { appendFile, mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { runAgentSession, type SandboxKind } from "../agent-session.ts";
import { exec } from "../exec.ts";
import { prepareReviewContext } from "./prepare.ts";
import { OUT_DIR } from "../run-dirs.ts";
import { reviewSession } from "./session.ts";
import { TRANSCRIPT_FILE } from "../transcript.ts";

/**
 * The entrypoint's budget, context prep included, so the session's abort
 * always lands inside the step's 13 min and the transcript gets written.
 */
const BUDGET_MS = 12 * 60_000;
const startedAt = Date.now();
const FACTORY_DIR = resolve(import.meta.dirname, "../..");

interface Pr {
  readonly number: number;
  readonly headSha: string;
  readonly headRef: string;
  readonly baseRef: string;
  readonly baseTip: string;
}

interface ReviewRun {
  readonly sandbox: SandboxKind;
  readonly repoDir: string;
  readonly pr: Pr;
  /** Where diff-lines.tsv, the transcript and Sandcastle's log go. */
  readonly scratchDir: string;
  readonly token: string;
  /** Told the ticket before the agent starts, so a failed session still names it. */
  readonly onTicket: (ticket: number) => Promise<void>;
}

async function runReview(r: ReviewRun): Promise<{ transcriptPath: string }> {
  const context = await prepareReviewContext({
    factoryDir: FACTORY_DIR,
    repoDir: r.repoDir,
    pr: r.pr.number,
    headRef: r.pr.headRef,
    baseTip: r.pr.baseTip,
    verdictDir: join(r.scratchDir, "verdict"),
  });
  await r.onTicket(context.ticket);
  const session = reviewSession(
    { pr: r.pr.number, ticket: context.ticket, mergeBase: context.mergeBase, baseRef: r.pr.baseRef, headSha: r.pr.headSha },
    { repoDir: r.repoDir, gitDir: context.gitDir, factoryDir: FACTORY_DIR },
  );
  const transcriptPath = join(r.scratchDir, TRANSCRIPT_FILE);
  await runAgentSession({
    sandbox: r.sandbox,
    repoDir: r.repoDir,
    ...session,
    token: r.token,
    abortAfterMs: Math.max(startedAt + BUDGET_MS - Date.now(), 1),
    transcriptPath,
    logPath: join(r.scratchDir, "sandcastle.log"),
  });
  return { transcriptPath };
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set.`);
  return value;
}

function prNumber(value: string | undefined): number {
  if (!value || !/^[1-9][0-9]*$/.test(value)) throw new Error(`'${value ?? ""}' is not a PR number.`);
  return Number(value);
}

async function inActions(): Promise<void> {
  await runReview({
    sandbox: "bwrap",
    repoDir: process.cwd(),
    pr: {
      number: prNumber(required("PR_NUMBER")),
      headSha: required("HEAD_SHA"),
      headRef: required("HEAD_REF"),
      baseRef: required("BASE_REF"),
      baseTip: required("BASE_TIP"),
    },
    scratchDir: required("RUNNER_TEMP"),
    token: required("CLAUDE_CODE_OAUTH_TOKEN"),
    onTicket: async (ticket) => {
      await appendFile(required("GITHUB_OUTPUT"), `ticket=${ticket}\n`);
      await appendFile(required("GITHUB_ENV"), `TICKET=${ticket}\n`);
    },
  });
}

async function dryRun(clone: string, pr: number): Promise<void> {
  const token = required("CLAUDE_CODE_OAUTH_TOKEN");
  const inClone = async (file: string, args: readonly string[], input?: string) =>
    (await exec(clone, file, args, input)).trim();

  // The same reads and the same filter as review.yml's "Resolve the PR".
  const repo = await inClone("gh", ["repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner"]);
  const prJson = await inClone("gh", ["api", `repos/${repo}/pulls/${pr}`]);
  const line = await inClone(join(FACTORY_DIR, "scripts/review/agent-prs"), [repo], `[${prJson}]`);
  if (!line) throw new Error(`PR #${pr} is not an open agent PR of ${repo}.`);
  const [number, headSha, headRef, baseRef, baseTip] = line.split("\t") as [string, string, string, string, string];

  await inClone("git", ["fetch", "-q", "origin", `pull/${pr}/head`, baseRef]);
  const scratchDir = await mkdtemp(join(tmpdir(), `factory-review-${pr}-`));
  const worktree = join(scratchDir, "checkout");
  await inClone("git", ["worktree", "add", "-q", "--detach", worktree, headSha]);

  let failure: unknown;
  try {
    await runReview({
      sandbox: "seatbelt",
      repoDir: worktree,
      pr: { number: Number(number), headSha, headRef, baseRef, baseTip },
      scratchDir,
      token,
      onTicket: async (ticket) => console.log(`Reviewing PR #${pr} at ${headSha} against ticket #${ticket}.`),
    });
  } catch (e) {
    failure = e;
  }

  // What the post job would post, read the way it reads it.
  const out = join(worktree, OUT_DIR);
  try {
    const verdict = await exec(scratchDir, join(FACTORY_DIR, "scripts/review/read-outcome"), [
      join(out, "outcome.json"),
      join(scratchDir, "description.txt"),
    ]);
    console.log(`Review verdict: ${verdict.trim()} (${(await readFile(join(scratchDir, "description.txt"), "utf8")).trim()})`);
    console.log(await readFile(join(out, "review.json"), "utf8"));
  } catch {
    console.log("No valid outcome file: the post job would fail the run.");
  }
  console.log(`Transcript: ${join(scratchDir, TRANSCRIPT_FILE)}`);
  console.log(`Checkout: ${worktree} (remove with: git -C ${clone} worktree remove --force ${worktree})`);
  if (failure !== undefined) throw failure;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { "dry-run": { type: "boolean" }, repo: { type: "string" }, pr: { type: "string" } },
  });
  if (values["dry-run"]) {
    if (!values.repo) throw new Error("--dry-run needs --repo <local clone>.");
    await dryRun(resolve(values.repo), prNumber(values.pr));
  } else {
    await inActions();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
