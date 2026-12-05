// The decompose task's entrypoint (#83, ADR 0001): once the implementer
// workflow's pick has said *decompose* and its claim step has claimed the
// spec, reads the spec's thread, runs the agent session in a sandbox and
// plans the filing from the agent's tickets file. The pick, the claim, the
// filing with GITHUB_TOKEN and the chaining stay in the workflow.
//
// Usage:
//   "$FACTORY/node_modules/.bin/tsx" "$FACTORY/src/decompose/main.ts"
//     In implementer.yml's decompose job, from the target repo's checkout of
//     its default branch. Reads SPEC, RUNNER_TEMP, CLAUDE_CODE_OAUTH_TOKEN,
//     GH_REPO and GH_TOKEN (the job's GITHUB_TOKEN, to read the thread and
//     the open tickets). Leaves the tickets file in $RUNNER_TEMP/decompose-out/,
//     the plan ({ok, spec, tickets, comment, remove, add}) in
//     $RUNNER_TEMP/<PLAN_FILE> for scripts/decompose/file, and the transcript
//     at $RUNNER_TEMP/<TRANSCRIPT_FILE>. Exits 1 if the session fails, or
//     the tickets file is missing or refused, printing every problem.
//   tsx src/decompose/main.ts --dry-run --repo <local clone> [--spec <n>]
//     On the owner's Mac (seatbelt, macOS 14+), with CLAUDE_CODE_OAUTH_TOKEN
//     exported and `gh` logged in. Decomposes spec <n>, or the spec the
//     pick would decompose, against a scratch clone of the local clone's
//     checked-out commit, and prints the prompt and the tickets it would
//     file. It only reads GitHub: nothing is claimed, filed or moved.
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { runAgentSession, type SandboxKind } from "../agent-session.ts";
import { exec } from "../exec.ts";
import { pick } from "../implementer/pick.ts";
import { TRANSCRIPT_FILE } from "../transcript.ts";
import { describePlan, PLAN_FILE, planFiling, readTickets, TICKETS_FILE, type Plan } from "./plan.ts";
import { prepareDecomposeContext } from "./prepare.ts";
import { decomposeSession } from "./session.ts";

/**
 * The entrypoint's budget, prep included, so the session's abort always
 * lands inside a 28 min agent step of a 30 min job, and the transcript and
 * telemetry still get written.
 */
const BUDGET_MS = 27 * 60_000;
const startedAt = Date.now();
const FACTORY_DIR = resolve(import.meta.dirname, "../..");

interface DecomposeRun {
  readonly sandbox: SandboxKind;
  readonly repoDir: string;
  /** `owner/name`. */
  readonly repo: string;
  readonly spec: number;
  /** Where the output directory, the transcript and Sandcastle's log go. */
  readonly scratchDir: string;
  readonly token: string;
}

/** Runs the session; the plan is only made if it ended well. */
async function runDecompose(r: DecomposeRun): Promise<Plan> {
  const outDir = join(r.scratchDir, "decompose-out");
  const { headSha, thread, openTickets } = await prepareDecomposeContext({
    repoDir: r.repoDir, outDir, repo: r.repo, factoryDir: FACTORY_DIR, spec: r.spec,
  });
  const session = decomposeSession({ repoDir: r.repoDir, outDir, factoryDir: FACTORY_DIR }, r.spec, thread, openTickets);
  console.log(`Decomposing spec #${r.spec} in ${r.repo} at ${headSha}. The prompt:\n${session.prompt}`);
  await runAgentSession({
    sandbox: r.sandbox,
    repoDir: r.repoDir,
    ...session,
    token: r.token,
    abortAfterMs: Math.max(startedAt + BUDGET_MS - Date.now(), 1),
    transcriptPath: join(r.scratchDir, TRANSCRIPT_FILE),
    logPath: join(r.scratchDir, "sandcastle.log"),
  });
  return planFiling(await readTickets(outDir), r.spec);
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set.`);
  return value;
}

function specNumber(value: string, from: string): number {
  const spec = Number(value);
  if (!Number.isInteger(spec) || spec <= 0) throw new Error(`${from} is not an issue number.`);
  return spec;
}

async function inActions(): Promise<void> {
  const scratchDir = required("RUNNER_TEMP");
  const plan = await runDecompose({
    sandbox: "bwrap",
    repoDir: process.cwd(),
    repo: required("GH_REPO"),
    spec: specNumber(required("SPEC"), "SPEC"),
    scratchDir,
    token: required("CLAUDE_CODE_OAUTH_TOKEN"),
  });
  if (!plan.ok) throw new Error(describePlan(plan));
  await writeFile(join(scratchDir, PLAN_FILE), JSON.stringify(plan));
  console.log(plan.tickets.length === 0 ? "A hand-back planned: nothing to file." : `${plan.tickets.length} sub-ticket(s) planned.`);
}

async function dryRun(clone: string, chosen: string | undefined): Promise<void> {
  const token = required("CLAUDE_CODE_OAUTH_TOKEN");
  // Asked in the owner's clone: the scratch clone's remote is a local path.
  const repo = (await exec(clone, "gh", ["repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner"])).trim();
  let spec = chosen === undefined ? undefined : specNumber(chosen, "--spec");
  if (spec === undefined) {
    // The same read and decision as implementer.yml's "Pick the next job".
    const pages: unknown = JSON.parse(await exec(clone, "gh", ["api", "--paginate", "--slurp", `repos/${repo}/issues?state=open&per_page=100`]));
    if (!Array.isArray(pages)) throw new Error("gh api returned no pages of issues.");
    // A decompose doesn't depend on the default branch; the pick needs one.
    const defaultBranch = (await exec(clone, "gh", ["repo", "view", "--json", "defaultBranchRef", "--jq", ".defaultBranchRef.name"])).trim();
    // The open PRs too: a spec to finish comes ahead of one to decompose.
    const prPages: unknown = JSON.parse(await exec(clone, "gh", ["api", "--paginate", "--slurp", `repos/${repo}/pulls?state=open&per_page=100`]));
    if (!Array.isArray(prPages)) throw new Error("gh api returned no pages of PRs.");
    const picked = pick({ issues: pages.flat(), defaultBranch, openPrs: prPages.flat() });
    if (picked.action !== "decompose") {
      console.log("No Building spec without sub-issues: the pick wouldn't decompose. Name one with --spec <n>.");
      return;
    }
    spec = picked.spec;
  }
  const scratchDir = await mkdtemp(join(tmpdir(), `factory-decompose-${spec}-`));
  const checkout = join(scratchDir, "checkout");
  await exec(clone, "git", ["clone", "-q", clone, checkout]);

  let failure: unknown;
  try {
    process.stdout.write(describePlan(await runDecompose({ sandbox: "seatbelt", repoDir: checkout, repo, spec, scratchDir, token })));
  } catch (e) {
    failure = e;
  }
  console.log(`Tickets file: ${join(scratchDir, "decompose-out", TICKETS_FILE)}`);
  console.log(`Transcript: ${join(scratchDir, TRANSCRIPT_FILE)}`);
  console.log(`Scratch dir: ${scratchDir} (remove with: rm -rf ${scratchDir})`);
  if (failure !== undefined) throw failure;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { "dry-run": { type: "boolean" }, repo: { type: "string" }, spec: { type: "string" } },
  });
  if (values["dry-run"]) {
    if (!values.repo) throw new Error("--dry-run needs --repo <local clone>.");
    await dryRun(resolve(values.repo), values.spec);
  } else {
    await inActions();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
