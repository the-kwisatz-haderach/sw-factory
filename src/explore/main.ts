// The explore task's entrypoint (#69, ADR 0001): picks the batch, then, once
// the workflow has claimed it, reads each ticket's thread, runs the agent
// session in a sandbox and plans the writes from the agent's findings file.
// The trigger, the claim, the writes check and the writes with GITHUB_TOKEN
// stay in the workflow.
//
// Usage:
//   "$FACTORY/node_modules/.bin/tsx" "$FACTORY/src/explore/main.ts" --batch
//     In the explore job. Reads GH_REPO and GH_TOKEN. Prints
//     {"batch": [...], "candidates": [...]}: the batch, the open Exploring
//     tickets oldest first, at most 5, architecture candidates left out; and
//     the Exploring architecture candidates, which are never explored. Each
//     is a JSON list of numbers, `[]` when there is none.
//   "$FACTORY/node_modules/.bin/tsx" "$FACTORY/src/explore/main.ts" --hand-backs
//     In the explore job. Reads CANDIDATES (the candidates --batch printed).
//     Prints the writes that hand them back to Needs human (a JSON list of
//     {ticket, comment, remove, add}) for the writes check.
//   "$FACTORY/node_modules/.bin/tsx" "$FACTORY/src/explore/main.ts"
//     In the explore job, from the target repo's checkout of its default
//     branch, after the claim. Reads BATCH (the JSON list --batch printed),
//     RUNNER_TEMP, CLAUDE_CODE_OAUTH_TOKEN, GH_REPO and GH_TOKEN (the job's
//     GITHUB_TOKEN, to read the threads). Leaves the findings file in
//     $RUNNER_TEMP/explore-out/, the planned writes (a JSON list of
//     {ticket, comment, remove, add}) in $RUNNER_TEMP/planned-writes.json for
//     the writes check, and the transcript at $RUNNER_TEMP/<TRANSCRIPT_FILE>.
//     Exits 1 if the session fails, or the findings file is missing or
//     refused, printing every problem.
//   tsx src/explore/main.ts --dry-run --repo <local clone>
//     On the owner's Mac (seatbelt, macOS 14+), with CLAUDE_CODE_OAUTH_TOKEN
//     exported and `gh` logged in. Explores the current batch against a
//     scratch clone of the local clone's checked-out commit and prints the
//     prompt and the writes it would make. It only reads GitHub: nothing is
//     claimed, posted or moved.
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { runAgentSession, type SandboxKind } from "../agent-session.ts";
import { exec } from "../exec.ts";
import { ticketClasses } from "../implementer/outcome.ts";
import { describePlan, FINDINGS_FILE, handBacks, planWrites, type Plan } from "./plan.ts";
import { prepareExploreContext, readBatch } from "./prepare.ts";
import { exploreSession } from "./session.ts";
import { TRANSCRIPT_FILE } from "../transcript.ts";

/**
 * The entrypoint's budget, prep included, so the session's abort always
 * lands inside an 18 min agent step of a 20 min job, and the transcript and
 * telemetry still get written.
 */
const BUDGET_MS = 17 * 60_000;
const startedAt = Date.now();
const FACTORY_DIR = resolve(import.meta.dirname, "../..");

interface ExploreRun {
  readonly sandbox: SandboxKind;
  readonly repoDir: string;
  /** `owner/name`. */
  readonly repo: string;
  readonly batch: readonly number[];
  /** Where the output directory, the transcript and Sandcastle's log go. */
  readonly scratchDir: string;
  readonly token: string;
}

/** Runs the session; the plan is only made if it ended well. */
async function runExplore(r: ExploreRun): Promise<Plan> {
  const outDir = join(r.scratchDir, "explore-out");
  const { headSha, threads, openTickets } = await prepareExploreContext({
    repoDir: r.repoDir, outDir, repo: r.repo, factoryDir: FACTORY_DIR, batch: r.batch,
  });
  const session = exploreSession({ repoDir: r.repoDir, outDir, factoryDir: FACTORY_DIR }, r.batch, threads, openTickets);
  console.log(`Exploring ${r.batch.map((t) => `#${t}`).join(", ")} in ${r.repo} at ${headSha}. The prompt:\n${session.prompt}`);
  await runAgentSession({
    sandbox: r.sandbox,
    repoDir: r.repoDir,
    ...session,
    token: r.token,
    abortAfterMs: Math.max(startedAt + BUDGET_MS - Date.now(), 1),
    transcriptPath: join(r.scratchDir, TRANSCRIPT_FILE),
    logPath: join(r.scratchDir, "sandcastle.log"),
  });
  let text: string;
  try {
    text = await readFile(join(outDir, FINDINGS_FILE), "utf8");
  } catch {
    throw new Error("The agent wrote no findings file.");
  }
  return planWrites(text, r.batch, await ticketClasses(FACTORY_DIR), openTickets.map((t) => t.number));
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set.`);
  return value;
}

/** A non-empty list of tickets the workflow passes back, as --batch printed it. */
function tickets(name: "BATCH" | "CANDIDATES"): number[] {
  const list: unknown = JSON.parse(required(name));
  if (!Array.isArray(list) || list.length === 0 || !list.every((t) => Number.isInteger(t) && t > 0)) {
    throw new Error(`${name} is not a non-empty JSON list of ticket numbers.`);
  }
  return list as number[];
}

async function inActions(): Promise<void> {
  const scratchDir = required("RUNNER_TEMP");
  const plan = await runExplore({
    sandbox: "bwrap",
    repoDir: process.cwd(),
    repo: required("GH_REPO"),
    batch: tickets("BATCH"),
    scratchDir,
    token: required("CLAUDE_CODE_OAUTH_TOKEN"),
  });
  if (!plan.ok) throw new Error(describePlan(plan));
  await writeFile(join(scratchDir, "planned-writes.json"), JSON.stringify(plan.writes));
  console.log(`${plan.writes.length} finding(s) planned.`);
}

async function dryRun(clone: string): Promise<void> {
  const token = required("CLAUDE_CODE_OAUTH_TOKEN");
  // Asked in the owner's clone: the scratch clone's remote is a local path.
  const repo = (await exec(clone, "gh", ["repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner"])).trim();
  const { batch, candidates } = await readBatch(clone, repo);
  if (candidates.length > 0) {
    console.log(`A run would hand back these architecture candidates, unexplored: ${candidates.map((t) => `#${t}`).join(", ")}.`);
  }
  if (batch.length === 0) {
    console.log("No ticket is Exploring.");
    return;
  }
  const scratchDir = await mkdtemp(join(tmpdir(), "factory-explore-"));
  const checkout = join(scratchDir, "checkout");
  await exec(clone, "git", ["clone", "-q", clone, checkout]);

  let failure: unknown;
  try {
    process.stdout.write(describePlan(await runExplore({ sandbox: "seatbelt", repoDir: checkout, repo, batch, scratchDir, token })));
  } catch (e) {
    failure = e;
  }
  console.log(`Findings file: ${join(scratchDir, "explore-out", FINDINGS_FILE)}`);
  console.log(`Transcript: ${join(scratchDir, TRANSCRIPT_FILE)}`);
  console.log(`Scratch dir: ${scratchDir} (remove with: rm -rf ${scratchDir})`);
  if (failure !== undefined) throw failure;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      batch: { type: "boolean" }, "hand-backs": { type: "boolean" }, "dry-run": { type: "boolean" }, repo: { type: "string" },
    },
  });
  if (values.batch) {
    console.log(JSON.stringify(await readBatch(process.cwd(), required("GH_REPO"))));
  } else if (values["hand-backs"]) {
    console.log(JSON.stringify(handBacks(tickets("CANDIDATES"))));
  } else if (values["dry-run"]) {
    if (!values.repo) throw new Error("--dry-run needs --repo <local clone>.");
    await dryRun(resolve(values.repo));
  } else {
    await inActions();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
