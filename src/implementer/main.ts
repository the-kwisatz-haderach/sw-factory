// The implementer's entrypoint (docs/factory-design.md §7, ADR 0001):
// prepares the ticket's branch and run directory, then runs the agent session
// in a sandbox. It replaces implementer.yml's branch-prep and agent steps;
// with --route, it also decides the run's route after the session (route.ts).
// The triggers, the daily cap, the pick and claim, concurrency, the timeouts,
// the push and `report-failure` stay in the workflow, which alone can see
// them or holds the tokens for them.
//
// Usage:
//   node "$FACTORY/node_modules/tsx/dist/cli.mjs" "$FACTORY/src/implementer/main.ts"
//     In implementer.yml's implement job, from the target repo's checkout.
//     Reads TICKET, BRANCH, PR_NUMBER (empty for a new branch), SPEC (empty
//     for a plain ticket; the checkout is then on its integration branch), GH_REPO,
//     RUNNER_TEMP, GITHUB_ENV and CLAUDE_CODE_OAUTH_TOKEN; GH_TOKEN for gh's
//     reads. With KIND=finish, TICKET is a spec, BRANCH its integration
//     branch (checked out with every branch fetched), and origin/DEFAULT_BRANCH
//     is merged in first; on a conflict the files go to
//     $RUNNER_TEMP/merge-conflicts.txt and no session runs. Sets BASE_SHA for later steps before the session starts, leaves
//     the agent's commits on the branch and its outcome file and PR body in
//     .factory-out/, and the transcript at
//     $RUNNER_TEMP/<TRANSCRIPT_FILE>. Exits 1 if the context
//     can't be prepared or the session fails.
//   node … src/implementer/main.ts --route
//     In implementer.yml's "Check the outcome" step, from the checkout, after
//     the step has fetched the default branch's CLAUDE.md to
//     $RUNNER_TEMP/default-claude.md. Reads TICKET, BRANCH, BASE_SHA, KIND,
//     PR_NUMBER, RUNNER_TEMP and GITHUB_OUTPUT. Writes `route` to GITHUB_OUTPUT, the
//     agent's comment to $RUNNER_TEMP/agent-comment.md and the `## Checks`
//     diff to $RUNNER_TEMP/checks-diff.txt, for the hand-back step, which
//     reads $RUNNER_TEMP/merge-conflicts.txt for a `merge-conflict`. Exits 1,
//     with an ::error:: per broken rule and no route, when the run fails.
//   tsx src/implementer/main.ts --dry-run --repo <local clone> [--ticket <n>]
//     On the owner's Mac (seatbelt, macOS 14+), under their gh login and with
//     CLAUDE_CODE_OAUTH_TOKEN exported. Prints what the pick (pick.ts) would
//     choose, as the workflow asks it, and stops if that is nothing; with
//     --ticket, builds ticket <n> whatever the pick says (as a plain ticket,
//     unless it is the pick). Prints the base and PR target. Builds in a scratch clone of
//     the local clone, from the base (the default branch or the spec's
//     integration branch) or the ticket's open PR, and
//     prints the route; a finish of a spec merges the default branch into
//     the integration branch there first, and stops at a conflict. It prints
//     the route, the commits and the PR body. It only reads GitHub:
//     nothing is pushed, posted or labelled, and the ticket isn't claimed.
import { appendFile, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { runAgentSession, type SandboxKind } from "../agent-session.ts";
import { exec } from "../exec.ts";
import { branches } from "../names.ts";
import { OUT_DIR } from "../run-dirs.ts";
import { integrationBranch, pick, type Pick } from "./pick.ts";
import { prepareImplementerContext } from "./prepare.ts";
import { routeRun } from "./route.ts";
import { readSnapshot } from "./snapshot.ts";
import { implementerSession } from "./session.ts";
import { TRANSCRIPT_FILE } from "../transcript.ts";

/**
 * The entrypoint's budget, prep included, so the session's abort always
 * lands inside the step's 40 min and the transcript gets written.
 */
const BUDGET_MS = 39 * 60_000;
const startedAt = Date.now();
const FACTORY_DIR = resolve(import.meta.dirname, "../..");

interface ImplementerRun {
  readonly sandbox: SandboxKind;
  readonly repoDir: string;
  readonly repo: string;
  readonly ticket: number;
  readonly pr: number | undefined;
  /** The Building spec a sub-ticket belongs to; undefined for a plain ticket. */
  readonly spec: number | undefined;
  /**
   * Finishing a spec (`ticket`), on its integration branch: the default
   * branch's commit to merge in before the session.
   */
  readonly finish: { readonly defaultRef: string } | undefined;
  /** Where the transcript and Sandcastle's log go. */
  readonly scratchDir: string;
  readonly token: string;
  /** The sandbox's Docker socket, when the target opted in (ADR 0003). */
  readonly dockerSocket: string | undefined;
  /** Told where the run started before the agent starts, so a failed session still records it. */
  readonly onBase: (baseSha: string) => Promise<void>;
}

/**
 * Prepares the run and runs the agent session. Returns the files a finishing
 * run's merge conflicted on, in which case no session ran; else empty.
 */
async function runImplementer(r: ImplementerRun): Promise<readonly string[]> {
  const { baseSha, conflicts } = await prepareImplementerContext({
    factoryDir: FACTORY_DIR,
    repoDir: r.repoDir,
    repo: r.repo,
    ticket: r.ticket,
    branch: r.finish === undefined ? branchOf(r.ticket) : integrationBranch(r.ticket),
    pr: r.pr,
    spec: r.spec,
    ...(r.finish === undefined ? {} : { finish: r.finish }),
  });
  await r.onBase(baseSha);
  if (conflicts.length > 0) return conflicts;
  const target = { ticket: r.ticket, pr: r.pr, spec: r.spec, finishing: r.finish !== undefined };
  await runAgentSession({
    sandbox: r.sandbox,
    repoDir: r.repoDir,
    ...implementerSession(target, { repoDir: r.repoDir, factoryDir: FACTORY_DIR }),
    token: r.token,
    ...(r.dockerSocket === undefined ? {} : { dockerSocket: r.dockerSocket }),
    abortAfterMs: Math.max(startedAt + BUDGET_MS - Date.now(), 1),
    transcriptPath: join(r.scratchDir, TRANSCRIPT_FILE),
    logPath: join(r.scratchDir, "sandcastle.log"),
  });
  return [];
}

const branchOf = (ticket: number) => `${branches.issue}${ticket}`;

/** Written by a finishing run whose merge conflicted, one file a line; read by the route mode and the hand-back step. */
const CONFLICTS_FILE = "merge-conflicts.txt";

/** The workflow's KIND: `finish` for a spec's finishing run, else a ticket's build. */
const finishing = () => process.env["KIND"] === "finish";

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set.`);
  return value;
}

function issueNumber(value: string | undefined, what: string): number {
  if (!value || !/^[1-9][0-9]*$/.test(value)) throw new Error(`'${value ?? ""}' is not a ${what} number.`);
  return Number(value);
}

async function inActions(): Promise<void> {
  const ticket = issueNumber(required("TICKET"), "ticket");
  // The workflow names the branch too; they must agree. A finishing run's
  // ticket is the spec, on its integration branch.
  const branch = finishing() ? integrationBranch(ticket) : branchOf(ticket);
  if (required("BRANCH") !== branch) throw new Error(`BRANCH is not ${branch}.`);
  const pr = process.env["PR_NUMBER"];
  const spec = process.env["SPEC"];
  const runnerTemp = required("RUNNER_TEMP");
  const conflicts = await runImplementer({
    sandbox: "bwrap",
    repoDir: process.cwd(),
    repo: required("GH_REPO"),
    ticket,
    pr: pr ? issueNumber(pr, "PR") : undefined,
    spec: spec ? issueNumber(spec, "spec") : undefined,
    // The checkout fetched every branch, the default one included.
    finish: finishing() ? { defaultRef: `origin/${required("DEFAULT_BRANCH")}` } : undefined,
    scratchDir: runnerTemp,
    token: required("CLAUDE_CODE_OAUTH_TOKEN"),
    // Set by scripts/setup-docker, which runs only when the target opted in.
    dockerSocket: process.env["SANDBOX_DOCKER_SOCKET"] || undefined,
    onBase: async (baseSha) => appendFile(required("GITHUB_ENV"), `BASE_SHA=${baseSha}\n`),
  });
  if (conflicts.length > 0) {
    await writeFile(join(runnerTemp, CONFLICTS_FILE), `${conflicts.join("\n")}\n`);
    console.log(`Merging ${required("DEFAULT_BRANCH")} into ${branch} conflicts in ${conflicts.join(", ")}: no session ran.`);
  }
}

/** The files a finishing run's merge conflicted on, as the implement step left them. */
async function conflictsIn(runnerTemp: string): Promise<string[]> {
  const text = await readFile(join(runnerTemp, CONFLICTS_FILE), "utf8").catch(() => "");
  return text.split("\n").filter((f) => f !== "");
}

async function routeInActions(): Promise<void> {
  const ticket = issueNumber(required("TICKET"), "ticket");
  const runnerTemp = required("RUNNER_TEMP");
  const routed = await routeRun({
    factoryDir: FACTORY_DIR,
    repoDir: process.cwd(),
    ticket,
    branch: required("BRANCH"),
    baseSha: required("BASE_SHA"),
    defaultClaudeMd: join(runnerTemp, "default-claude.md"),
    ...(finishing() ? { finish: { conflicts: await conflictsIn(runnerTemp), opensPr: !process.env["PR_NUMBER"] } } : {}),
  });
  for (const warning of routed.warnings) console.log(`::warning::${warning}`);
  if (routed.route === "failed") {
    for (const problem of routed.problems) console.log(`::error::${problem}`);
    process.exitCode = 1;
    return;
  }
  if (routed.comment !== undefined) await writeFile(join(runnerTemp, "agent-comment.md"), `${routed.comment}\n`);
  if (routed.checksDiff !== undefined) await writeFile(join(runnerTemp, "checks-diff.txt"), routed.checksDiff);
  await appendFile(required("GITHUB_OUTPUT"), `route=${routed.route}\n`);
}

async function dryRun(clone: string, chosen: number | undefined): Promise<void> {
  const token = required("CLAUDE_CODE_OAUTH_TOKEN");
  const inClone = async (file: string, args: readonly string[], input?: string) =>
    (await exec(clone, file, args, input)).trim();
  const script = (path: string) => join(FACTORY_DIR, "scripts", path);

  // The same reads and decisions as implementer.yml's "Pick the next job",
  // "Find an open PR to continue" and "Pre-flight".
  const repo = await inClone("gh", ["repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner"]);
  const snapshot = await readSnapshot(clone, repo);
  const { defaultBranch } = snapshot;
  const picked = pick(snapshot);
  if (picked.ready.length > 0) {
    console.log(`Would ready: ${picked.ready.map((t) => `#${t}`).join(", ")} (not labelled: a dry run only reads).`);
  }
  console.log(`Pick: ${pickLine(picked)}.`);
  const ticket = chosen ?? (picked.action === "build" ? picked.ticket : picked.action === "finish" ? picked.spec : undefined);
  if (ticket === undefined) return;
  // A --ticket other than the pick's is built as a plain ticket.
  const build = picked.action === "build" && picked.ticket === ticket ? picked : undefined;
  const finish = picked.action === "finish" && picked.spec === ticket ? picked : undefined;
  const spec = build?.spec ?? undefined;
  const baseBranch = build?.base ?? finish?.base ?? defaultBranch;
  const prTarget = build?.prTarget ?? finish?.prTarget ?? defaultBranch;
  const branch = finish === undefined ? branchOf(ticket) : finish.base;
  const prList = await inClone("gh", ["pr", "list", "--repo", repo, "--head", branch, "--state", "open", "--json", "number,isCrossRepository"]);
  const prLine = await inClone(script("implementer/pr-to-continue"), [], prList);
  const pr = prLine ? Number(prLine) : undefined;

  const fetched = async (ref: string) => {
    await inClone("git", ["fetch", "-q", "origin", ref]);
    return inClone("git", ["rev-parse", "FETCH_HEAD"]);
  };
  const defaultTip = await fetched(defaultBranch);
  // The workflow cuts a missing integration branch from the default tip; a
  // finishing run needs it to exist.
  const baseTip =
    baseBranch === defaultBranch
      ? defaultTip
      : await fetched(baseBranch).catch((e: unknown) => {
          if (finish !== undefined) throw new Error(`${baseBranch} doesn't exist: the finishing run would fail at its checkout.`, { cause: e });
          console.log(`${baseBranch} doesn't exist yet: the run would create it from ${defaultBranch} at ${defaultTip}.`);
          return defaultTip;
        });
  const start = pr === undefined ? baseTip : await fetched(branch);

  const scratchDir = await mkdtemp(join(tmpdir(), `factory-implementer-${ticket}-`));
  const defaultClaudeMd = join(scratchDir, "default-claude.md");
  await writeFile(defaultClaudeMd, await exec(clone, "git", ["show", `${defaultTip}:CLAUDE.md`]).catch(() => ""));
  await exec(clone, script("implementer/checks-section"), [defaultClaudeMd]).catch(() => {
    throw new Error(`CLAUDE.md on ${defaultBranch} has no ## Checks section: the run would hand the ticket back at pre-flight.`);
  });

  // A scratch clone, not a worktree: the run makes the ticket's branch and
  // commits on it, which must not touch the owner's clone.
  const checkout = join(scratchDir, "checkout");
  await inClone("git", ["clone", "-q", "--no-checkout", clone, checkout]);
  const inCheckout = async (args: readonly string[]) => (await exec(checkout, "git", args)).trim();
  // Continuing a PR, or finishing a spec, the checkout is on its branch;
  // else prep makes it.
  const onBranch = pr !== undefined || finish !== undefined;
  await inCheckout(onBranch ? ["checkout", "-q", "-b", branch, start] : ["checkout", "-q", "--detach", start]);
  console.log(
    `${finish === undefined ? "Building ticket" : "Finishing spec"} #${ticket} of ${repo} ` +
      `${pr === undefined ? `from ${baseBranch}` : `on PR #${pr}`} at ${start}` +
      `${finish === undefined ? "" : `, merging ${defaultBranch} at ${defaultTip} in first`}; ` +
      `its PR ${pr === undefined ? "would target" : "targets"} ${prTarget}${finish === undefined ? "" : ` and say Closes #${ticket}`}.`,
  );

  let failure: unknown;
  let base = start;
  let conflicts: readonly string[] = [];
  try {
    conflicts = await runImplementer({
      sandbox: "seatbelt",
      repoDir: checkout,
      repo,
      ticket,
      pr,
      spec,
      finish: finish === undefined ? undefined : { defaultRef: defaultTip },
      scratchDir,
      token,
      // A dry run gets no Docker, opted in or not (ADR 0003): the owner's own
      // daemon would reach the owner's machine.
      dockerSocket: undefined,
      onBase: async (baseSha) => {
        base = baseSha;
      },
    });
  } catch (e) {
    failure = e;
  }

  // The same route as the workflow's "Check the outcome" step decides; a
  // failed session still shows what it left.
  try {
    const routed = await routeRun({
      factoryDir: FACTORY_DIR,
      repoDir: checkout,
      ticket,
      branch,
      baseSha: base,
      defaultClaudeMd,
      ...(finish === undefined ? {} : { finish: { conflicts, opensPr: pr === undefined } }),
    });
    console.log(`Route: ${routed.route}`);
    for (const problem of routed.problems) console.log(`  broken: ${problem}`);
    for (const warning of routed.warnings) console.log(`  warning: ${warning}`);
    for (const file of routed.conflicts ?? []) console.log(`  conflicts: ${file}`);
    if (routed.comment !== undefined) console.log(routed.comment);
    if (routed.checksDiff !== undefined) console.log(routed.checksDiff);
    console.log(`Commits:\n${(await inCheckout(["log", "--oneline", `${base}..HEAD`])) || "(none)"}`);
    console.log(await readFile(join(checkout, OUT_DIR, "pr-body.md"), "utf8").catch(() => "(no PR body)"));
  } catch (e) {
    console.log(`The route couldn't be decided: ${e instanceof Error ? e.message : e}`);
    failure ??= e;
  }
  console.log(`Transcript: ${join(scratchDir, TRANSCRIPT_FILE)}`);
  console.log(`Checkout: ${checkout} (remove with: rm -rf ${scratchDir})`);
  if (failure !== undefined) throw failure;
}

function pickLine(picked: Pick): string {
  switch (picked.action) {
    case "build":
      return `build #${picked.ticket} from ${picked.base}, PR into ${picked.prTarget}`;
    case "finish":
      return `finish spec #${picked.spec} on ${picked.base}, PR into ${picked.prTarget}`;
    case "decompose":
      return `decompose spec #${picked.spec} (dry-run it with src/decompose/main.ts --dry-run --repo <clone>)`;
    case "nothing":
      return "nothing to build";
  }
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      "dry-run": { type: "boolean" },
      route: { type: "boolean" },
      repo: { type: "string" },
      ticket: { type: "string" },
    },
  });
  if (values["dry-run"]) {
    if (!values.repo) throw new Error("--dry-run needs --repo <local clone>.");
    await dryRun(resolve(values.repo), values.ticket === undefined ? undefined : issueNumber(values.ticket, "ticket"));
  } else if (values.route) {
    await routeInActions();
  } else {
    await inActions();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
