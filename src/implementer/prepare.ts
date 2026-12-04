// Prepares what the implementer's agent reads (docs/factory-design.md §7),
// with the factory's scripts, in the target repo's checkout: the ticket's
// branch, the run and output directories, and the commit identity. GitHub is
// only read here, through `gh` and whatever login the caller has: the job's
// GITHUB_TOKEN in CI, the owner's in a dry run. None of it reaches the sandbox.
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { exec } from "../exec.ts";
import { OUT_DIR, RUN_DIR } from "../run-dirs.ts";
import { integrationBranch } from "./pick.ts";

export interface PrepareOptions {
  /** The factory plugin checkout, for its scripts. */
  readonly factoryDir: string;
  /** The target repo's checkout: the default branch, or the open PR's branch. */
  readonly repoDir: string;
  /** `owner/name`, for the reads. */
  readonly repo: string;
  readonly ticket: number;
  /** `agent/issue-<n>`. */
  readonly branch: string;
  /** The open PR the run continues, whose branch is already checked out. */
  readonly pr: number | undefined;
  /**
   * The Building spec a sub-ticket belongs to, whose integration branch is
   * checked out for a new branch; undefined for a plain ticket.
   */
  readonly spec: number | undefined;
}

export interface ImplementerContext {
  /** What the run started from: the default branch's tip, or the PR's head. */
  readonly baseSha: string;
}

// claude[bot], the official Claude GitHub App's user (§4), so the commits
// are attributed to the identity that pushes them. claude-code-action set
// the same with its bot_id and bot_name.
const COMMIT_NAME = "claude[bot]";
const COMMIT_EMAIL = "209825114+claude[bot]@users.noreply.github.com";

export async function prepareImplementerContext(o: PrepareOptions): Promise<ImplementerContext> {
  const script = (path: string) => join(o.factoryDir, "scripts", path);
  const run = (file: string, args: readonly string[], input?: string) => exec(o.repoDir, file, args, input);
  const api = async (path: string): Promise<unknown[]> =>
    (JSON.parse(await run("gh", ["api", "--paginate", "--slurp", `repos/${o.repo}/${path}?per_page=100`])) as unknown[][]).flat();

  // Continuing a PR, the checkout is already on its branch, and the base is
  // the PR's head, so the outcome checks see only this run's commits.
  if (o.pr === undefined) await run("git", ["checkout", "-q", "-b", o.branch]);
  const baseSha = (await run("git", ["rev-parse", "HEAD"])).trim();

  // Written before the session: the sandbox mounts .git/config read-only,
  // and Sandcastle hands the identity on to the sandbox's git.
  await run("git", ["config", "user.name", COMMIT_NAME]);
  await run("git", ["config", "user.email", COMMIT_EMAIL]);

  // Both directories are git-ignored for this checkout only, so neither the
  // inputs nor the agent's outcome file and PR body can be committed.
  const runDir = join(o.repoDir, RUN_DIR);
  await mkdir(runDir, { recursive: true });
  await mkdir(join(o.repoDir, OUT_DIR), { recursive: true });
  const exclude = resolve(o.repoDir, (await run("git", ["rev-parse", "--git-path", "info/exclude"])).trim());
  await mkdir(dirname(exclude), { recursive: true });
  await appendFile(exclude, `/${RUN_DIR}/\n/${OUT_DIR}/\n`);

  const issue = await run("gh", ["issue", "view", String(o.ticket), "--repo", o.repo, "--json", "number,title,body,comments"]);
  await writeFile(join(runDir, "ticket.md"), await run(script("ticket-thread"), [], issue));

  if (o.pr !== undefined) {
    const [comments, reviews, reviewComments, view] = await Promise.all([
      api(`issues/${o.pr}/comments`),
      api(`pulls/${o.pr}/reviews`),
      api(`pulls/${o.pr}/comments`),
      run("gh", ["pr", "view", String(o.pr), "--repo", o.repo, "--json", "number,title,url"]),
    ]);
    const pr = { ...(JSON.parse(view) as object), comments, reviews, review_comments: reviewComments };
    await writeFile(join(runDir, "pr.md"), await run(script("implementer/pr-context"), [], JSON.stringify(pr)));
  }

  // A sub-ticket is one slice of its spec: the agent reads the whole spec,
  // and what the slices it builds on did, from their merged PRs' bodies.
  if (o.spec !== undefined) {
    const spec = await run("gh", ["issue", "view", String(o.spec), "--repo", o.repo, "--json", "number,title,body,comments"]);
    await writeFile(join(runDir, "spec.md"), await run(script("ticket-thread"), [], spec));
    const target = integrationBranch(o.spec);
    const blockers = (await api(`issues/${o.ticket}/dependencies/blocked_by`)).map(blockerOf);
    const merged = await Promise.all(
      blockers.map(async (b) =>
        (JSON.parse(
          await run("gh", [
            "pr", "list", "--repo", o.repo, "--head", `agent/issue-${b.number}`, "--base", target,
            "--state", "merged", "--json", "number,title,body,url",
          ]),
        ) as MergedPr[])[0],
      ),
    );
    await writeFile(join(runDir, "blockers.md"), blockersMarkdown(o.ticket, target, blockers, merged));
  }

  return { baseSha };
}

interface Blocker {
  readonly number: number;
  readonly title: string;
  readonly notPlanned: boolean;
}

interface MergedPr {
  readonly number: number;
  readonly title: string;
  readonly body: string;
  readonly url: string;
}

function blockerOf(raw: unknown): Blocker {
  const { number, title, state_reason: reason } = raw as Record<string, unknown>;
  if (typeof number !== "number" || typeof title !== "string") throw new Error("A blocker has no number or title.");
  return { number, title, notPlanned: reason === "not_planned" };
}

/** Each blocker with its merged PR's body, or why it has none. */
function blockersMarkdown(
  ticket: number,
  target: string,
  blockers: readonly Blocker[],
  merged: readonly (MergedPr | undefined)[],
): string {
  const sections = blockers.map((b, i) => {
    const pr = merged[i];
    if (pr === undefined) {
      return `\n---\n\n## #${b.number}: ${b.title}, closed${b.notPlanned ? " as not planned" : ""}, with no merged PR\n`;
    }
    return `\n---\n\n## #${b.number}: ${b.title}, merged by PR #${pr.number}: ${pr.title}\n\n${pr.url}\n\n${pr.body}\n`;
  });
  const none = blockers.length === 0 ? "\nNone: this sub-ticket builds on no other.\n" : "";
  return `# The blockers of #${ticket}, merged into \`${target}\`\n${none}${sections.join("")}`;
}
