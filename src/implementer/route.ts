// Decides a finished implementer run's route (GLOSSARY: Route): the agent's
// outcome file checked against the task contract (docs/factory-design.md §7
// step 8). implementer.yml's "Check the outcome" step and the dry run both
// call it, so the two always agree.
//
// Run from the checkout after the agent session. Git here treats the
// checkout as the agent's, so it never recurses into submodules, whose config
// the agent wrote (CODING_STANDARDS.md, Workflows).
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { exec } from "../exec.ts";
import { routes, type RouteName } from "../names.ts";
import { OUT_DIR, RUN_DIR } from "../run-dirs.ts";
import { readOutcome, ticketClasses } from "./outcome.ts";

/**
 * Every route a run can take: the names registry's, which a run the agent
 * ended on purpose takes, and `failed`, which fails the run. `checks-changed`
 * and `merge-conflict` (a finishing run that couldn't merge the default
 * branch in) are hand-backs to a human, as `needs-human` is.
 */
export type Route = RouteName | "failed";
export const ROUTES: readonly Route[] = [...(Object.values(routes) as RouteName[]), "failed"];

export interface RunToRoute {
  readonly factoryDir: string;
  /** The checkout the agent worked in. */
  readonly repoDir: string;
  readonly ticket: number;
  /** The ticket's branch, which the agent must still be on. */
  readonly branch: string;
  /** Where this run started: a `done` needs a commit after it. */
  readonly baseSha: string;
  /**
   * The default branch's CLAUDE.md, fetched after the session so the agent
   * never held this copy. A missing file means the default branch has none.
   */
  readonly defaultClaudeMd: string;
  /**
   * Finishing a spec: `ticket` is the spec, `branch` its integration branch
   * and `baseSha` the branch after the default branch was merged in.
   */
  readonly finish?: {
    /** The files the merge conflicted on: if any, no session ran. */
    readonly conflicts: readonly string[];
    /**
     * The run opens the spec's PR, rather than continuing it: the
     * integration branch already holds the work, so the agent may add none.
     */
    readonly opensPr: boolean;
  };
}

export interface Routed {
  readonly route: Route;
  /** Every rule a `failed` broke, so a run names all of them at once. */
  readonly problems: readonly string[];
  /** What doesn't change the route but a human should see. */
  readonly warnings: readonly string[];
  /** The agent's question or give-up reason, for `needs-human`. */
  readonly comment?: string;
  /** The `## Checks` section's `diff -u`, default branch first, for `checks-changed`. */
  readonly checksDiff?: string;
  /** The files a finishing run's merge conflicted on, for `merge-conflict`. */
  readonly conflicts?: readonly string[];
}

/** Paths a run must never commit: the CI it is judged by, and the run directories. */
const FORBIDDEN = [".github/workflows/", ".github/actions/factory-setup/", `${RUN_DIR}/`, `${OUT_DIR}/`];

const PR_BODY_HEADINGS = ["Summary", "Evidence", "Merge Danger"];

export async function routeRun(r: RunToRoute): Promise<Routed> {
  const git = async (...args: string[]) => (await exec(r.repoDir, "git", args)).trim();
  const out = (name: string) => readFile(join(r.repoDir, OUT_DIR, name), "utf8").catch(() => undefined);

  const conflicts = r.finish?.conflicts ?? [];
  if (conflicts.length > 0) return { route: routes.mergeConflict, problems: [], warnings: [], conflicts };

  const reading = readOutcome(await out("outcome.json"), await ticketClasses(r.factoryDir));
  if (!reading.ok) return { route: "failed", problems: [reading.problem], warnings: [] };
  if (reading.outcome.outcome === "needs-human") {
    return { route: routes.needsHuman, problems: [], warnings: [], comment: reading.outcome.comment };
  }

  // The whole PR, not just this run's commits, must leave the commands it is
  // judged by as the default branch defines them. A retry can't fix that, so
  // it goes to a human rather than failing the run.
  const checksDiff = await checksSectionDiff(r);
  if (checksDiff !== undefined) return { route: routes.checksChanged, problems: [], warnings: [], checksDiff };

  const problems: string[] = [];
  const missing = prBodyMissing(await out("pr-body.md"), r.ticket);
  if (missing === undefined) problems.push("The agent wrote no PR body.");
  else if (missing.length > 0) problems.push(`The PR body is missing: ${missing.join(", ")}.`);
  if ((await git("rev-parse", "--abbrev-ref", "HEAD")) !== r.branch) problems.push(`The agent left branch ${r.branch}.`);
  if (r.finish?.opensPr !== true && Number(await git("rev-list", "--count", `${r.baseSha}..HEAD`)) === 0) {
    problems.push("Outcome is 'done' but the agent made no commits.");
  }
  const forbidden = (await git("diff", "--name-only", r.baseSha, "HEAD"))
    .split("\n")
    .filter((path) => FORBIDDEN.some((prefix) => path.startsWith(prefix)));
  if (forbidden.length > 0) problems.push(`The agent committed files it must never touch: ${forbidden.join(", ")}.`);
  if (problems.length > 0) return { route: "failed", problems, warnings: [] };

  // Uncommitted edits are never pushed, which is the agent's loss, not a broken contract.
  const dirty = (await git("status", "--porcelain", "--ignore-submodules=all")) !== "";
  return { route: routes.done, problems: [], warnings: dirty ? ["Uncommitted changes left by the agent are not pushed."] : [] };
}

/** What the PR body lacks of `Closes #<ticket>` and the required headings; `undefined` if there is none. */
function prBodyMissing(body: string | undefined, ticket: number): string[] | undefined {
  if (body === undefined) return undefined;
  const missing: string[] = [];
  if (!new RegExp(`(^|[^A-Za-z0-9_])Closes #${ticket}([^0-9]|$)`, "m").test(body)) missing.push(`Closes #${ticket}`);
  for (const heading of PR_BODY_HEADINGS) {
    if (!new RegExp(`^## ${heading}[ \\t]*$`, "m").test(body)) missing.push(`## ${heading}`);
  }
  return missing;
}

/**
 * The `diff -u` of CLAUDE.md's `## Checks` section between the default
 * branch and HEAD (committed only: uncommitted edits are never pushed), or
 * `undefined` if the section is the same. A missing file or section reads as
 * empty, so deleting either counts as a change. The section is
 * scripts/implementer/checks-section's, which pre-flight and opt-in use too.
 */
async function checksSectionDiff(r: RunToRoute): Promise<string | undefined> {
  const scratch = await mkdtemp(join(tmpdir(), "factory-route-"));
  try {
    const head = join(scratch, "head-claude.md");
    await writeFile(head, await exec(r.repoDir, "git", ["show", "HEAD:CLAUDE.md"]).catch(() => ""));
    const section = (file: string) =>
      exec(r.repoDir, join(r.factoryDir, "scripts/implementer/checks-section"), [file]).catch(() => "");
    const before = join(scratch, "default-section");
    const after = join(scratch, "head-section");
    await writeFile(before, await section(r.defaultClaudeMd));
    await writeFile(after, await section(head));
    try {
      await execFileAsync("diff", ["-u", "--label", "default branch", "--label", "this PR", before, after]);
      return undefined;
    } catch (e) {
      const failed = e as { code?: unknown; stdout?: unknown };
      if (failed.code === 1 && typeof failed.stdout === "string") return failed.stdout;
      throw e;
    }
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

const execFileAsync = promisify(execFile);
