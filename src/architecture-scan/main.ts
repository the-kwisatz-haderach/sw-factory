// The architecture scan's entrypoint (#49, ADR 0001): prepares the checkout,
// runs the agent session in a sandbox, then plans the issues to file from the
// agent's candidates file. The triggers, the gate on open candidates, the
// timeouts and the filing with GITHUB_TOKEN stay in the workflow.
//
// Usage:
//   node "$FACTORY/node_modules/tsx/dist/cli.mjs" "$FACTORY/src/architecture-scan/main.ts"
//     In the scan job, from the target repo's checkout of its default branch.
//     Reads RUNNER_TEMP, CLAUDE_CODE_OAUTH_TOKEN, GH_REPO and GH_TOKEN (the
//     job's GITHUB_TOKEN, to read the closed candidates). Leaves the candidates
//     file in $RUNNER_TEMP/scan-out/, the planned issues (a JSON list of
//     {title, body, labels}) in $RUNNER_TEMP/planned-issues.json for the
//     filing step, and the transcript at
//     $RUNNER_TEMP/claude-execution-output.json. Exits 1 if the session fails
//     or the candidates file is missing or malformed.
//   tsx src/architecture-scan/main.ts --dry-run --repo <local clone>
//     On the owner's Mac (seatbelt, macOS 14+), with CLAUDE_CODE_OAUTH_TOKEN
//     exported and `gh` logged in. Scans a scratch clone of the local clone's
//     checked-out commit and prints the prompt and the issues it would file.
//     It only reads GitHub, for the closed candidates.
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { runAgentSession, type SandboxKind } from "../agent-session.ts";
import { exec } from "../exec.ts";
import { CANDIDATES_FILE, describePlan, planIssues, type PlannedIssue } from "./plan.ts";
import { prepareScanContext } from "./prepare.ts";
import { scanSession } from "./session.ts";

/**
 * The entrypoint's budget, prep included, so the session's abort always
 * lands inside an 18 min agent step of a 20 min job, and the transcript and
 * telemetry still get written.
 */
const BUDGET_MS = 17 * 60_000;
const startedAt = Date.now();
const FACTORY_DIR = resolve(import.meta.dirname, "../..");

interface ScanRun {
  readonly sandbox: SandboxKind;
  readonly repoDir: string;
  /** `owner/name`, for the closed candidates. */
  readonly repo: string;
  /** Where the output directory, the transcript and Sandcastle's log go. */
  readonly scratchDir: string;
  readonly token: string;
}

/** Runs the scan; the plan is only made if the session ended well. */
async function runScan(r: ScanRun): Promise<PlannedIssue[]> {
  const outDir = join(r.scratchDir, "scan-out");
  const { headSha, closedCandidates } = await prepareScanContext({ repoDir: r.repoDir, outDir, repo: r.repo });
  const session = scanSession({ repoDir: r.repoDir, outDir, factoryDir: FACTORY_DIR }, closedCandidates);
  console.log(`Scanning ${r.repo} at ${headSha}. The prompt:\n${session.prompt}`);
  await runAgentSession({
    sandbox: r.sandbox,
    repoDir: r.repoDir,
    ...session,
    token: r.token,
    abortAfterMs: Math.max(startedAt + BUDGET_MS - Date.now(), 1),
    transcriptPath: join(r.scratchDir, "claude-execution-output.json"),
    logPath: join(r.scratchDir, "sandcastle.log"),
  });
  let text: string;
  try {
    text = await readFile(join(outDir, CANDIDATES_FILE), "utf8");
  } catch {
    throw new Error("The agent wrote no candidates file.");
  }
  return planIssues(text);
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set.`);
  return value;
}

async function inActions(): Promise<void> {
  const scratchDir = required("RUNNER_TEMP");
  const issues = await runScan({
    sandbox: "bwrap",
    repoDir: process.cwd(),
    repo: required("GH_REPO"),
    scratchDir,
    token: required("CLAUDE_CODE_OAUTH_TOKEN"),
  });
  await writeFile(join(scratchDir, "planned-issues.json"), JSON.stringify(issues));
  console.log(`${issues.length} architecture candidate(s) planned.`);
}

async function dryRun(clone: string): Promise<void> {
  const token = required("CLAUDE_CODE_OAUTH_TOKEN");
  const scratchDir = await mkdtemp(join(tmpdir(), "factory-architecture-scan-"));
  // A scratch clone, not the owner's clone: prep may unshallow it. A local
  // clone carries the full history.
  const checkout = join(scratchDir, "checkout");
  await exec(clone, "git", ["clone", "-q", clone, checkout]);
  // Asked in the owner's clone: the scratch clone's remote is a local path.
  const repo = (await exec(clone, "gh", ["repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner"])).trim();

  let failure: unknown;
  try {
    process.stdout.write(describePlan(await runScan({ sandbox: "seatbelt", repoDir: checkout, repo, scratchDir, token })));
  } catch (e) {
    failure = e;
  }
  console.log(`Candidates file: ${join(scratchDir, "scan-out", CANDIDATES_FILE)}`);
  console.log(`Transcript: ${join(scratchDir, "claude-execution-output.json")}`);
  console.log(`Scratch dir: ${scratchDir} (remove with: rm -rf ${scratchDir})`);
  if (failure !== undefined) throw failure;
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { "dry-run": { type: "boolean" }, repo: { type: "string" } } });
  if (values["dry-run"]) {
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
