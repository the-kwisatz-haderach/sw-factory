// Prepares what the implementer's agent reads (docs/factory-design.md §7),
// with the factory's scripts, in the target repo's checkout: the ticket's
// branch, the run and output directories, and the commit identity. GitHub is
// only read here, through `gh` and whatever login the caller has: the job's
// GITHUB_TOKEN in CI, the owner's in a dry run. None of it reaches the sandbox.
import { execFile } from "node:child_process";
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { exec } from "../exec.ts";
import { branches } from "../names.ts";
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
  /**
   * Finishing a spec: `ticket` is the spec and `branch` its integration
   * branch, checked out (with its open PR, if review sent it back). The
   * default branch's commit at `defaultRef` is merged in first.
   */
  readonly finish?: { readonly defaultRef: string };
}

export interface ImplementerContext {
  /**
   * What the agent starts from: the base's tip, the PR's head or, finishing
   * a spec, the integration branch after the merge.
   */
  readonly baseSha: string;
  /**
   * The files a finishing run's merge conflicted on, after which the merge
   * was undone and no run context written: no session runs. Else empty.
   */
  readonly conflicts: readonly string[];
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
  // the PR's head, so the outcome checks see only this run's commits. A
  // finishing run is on its integration branch already.
  if (o.pr === undefined && o.finish === undefined) await run("git", ["checkout", "-q", "-b", o.branch]);

  // Written before the session: the sandbox mounts .git/config read-only,
  // and Sandcastle hands the identity on to the sandbox's git. Before the
  // merge too, which is made as claude[bot] like any commit the run pushes.
  await run("git", ["config", "user.name", COMMIT_NAME]);
  await run("git", ["config", "user.email", COMMIT_EMAIL]);

  if (o.finish !== undefined) {
    const conflicts = await mergeDefaultBranch(o.repoDir, run, o.finish.defaultRef, o.branch);
    if (conflicts.length > 0) return { baseSha: (await run("git", ["rev-parse", "HEAD"])).trim(), conflicts };
  }
  // After a finishing run's merge, so the outcome checks see only the
  // agent's commits, not the default branch's own changes.
  const baseSha = (await run("git", ["rev-parse", "HEAD"])).trim();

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

  // Each closed issue with the PR that merged it into `target`, if any.
  const mergedInto = (target: string, issues: readonly ClosedIssue[]) =>
    Promise.all(
      issues.map(async (b) =>
        (JSON.parse(
          await run("gh", [
            "pr", "list", "--repo", o.repo, "--head", `${branches.issue}${b.number}`, "--base", target,
            "--state", "merged", "--json", "number,title,body,url",
          ]),
        ) as MergedPr[])[0],
      ),
    );

  // A sub-ticket is one slice of its spec: the agent reads the whole spec,
  // and what the slices it builds on did, from their merged PRs' bodies.
  if (o.spec !== undefined) {
    const spec = await run("gh", ["issue", "view", String(o.spec), "--repo", o.repo, "--json", "number,title,body,comments"]);
    await writeFile(join(runDir, "spec.md"), await run(script("ticket-thread"), [], spec));
    const target = integrationBranch(o.spec);
    const blockers = (await api(`issues/${o.ticket}/dependencies/blocked_by`)).map(closedIssueOf);
    const heading = `# The blockers of #${o.ticket}, merged into \`${target}\``;
    const none = "None: this sub-ticket builds on no other.";
    await writeFile(join(runDir, "blockers.md"), mergedMarkdown(heading, none, blockers, await mergedInto(target, blockers)));
  }

  // Finishing, the ticket is the spec, and the PR covers all of it: the agent
  // reads what each sub-ticket did, from its merged PR's body.
  if (o.finish !== undefined) {
    const subTickets = (await api(`issues/${o.ticket}/sub_issues`)).map(closedIssueOf);
    const heading = `# The sub-tickets of #${o.ticket}, merged into \`${o.branch}\``;
    const none = "None: the spec has no sub-tickets.";
    await writeFile(join(runDir, "sub-tickets.md"), mergedMarkdown(heading, none, subTickets, await mergedInto(o.branch, subTickets)));
  }

  return { baseSha, conflicts: [] };
}

/**
 * Merges the default branch at `ref` into the checked-out integration
 * branch: a merge commit, or nothing if it is already up to date. On a
 * conflict the merge is undone and the conflicting files returned. Any other
 * failure throws.
 */
async function mergeDefaultBranch(
  repoDir: string,
  run: (file: string, args: readonly string[]) => Promise<string>,
  ref: string,
  branch: string,
): Promise<string[]> {
  // The identity in the environment too, which git ranks above the config,
  // so the merge is claude[bot]'s whatever the caller's environment says.
  const env = {
    ...process.env,
    GIT_AUTHOR_NAME: COMMIT_NAME,
    GIT_AUTHOR_EMAIL: COMMIT_EMAIL,
    GIT_COMMITTER_NAME: COMMIT_NAME,
    GIT_COMMITTER_EMAIL: COMMIT_EMAIL,
  };
  const message = `Merge ${ref.replace(/^origin\//, "")} into ${branch}`;
  try {
    await promisify(execFile)("git", ["merge", "-q", "--no-edit", "-m", message, ref], { cwd: repoDir, env });
    return [];
  } catch (e) {
    const conflicts = (await run("git", ["diff", "--name-only", "--diff-filter=U"])).split("\n").filter((f) => f !== "");
    if (conflicts.length === 0) throw e;
    await run("git", ["merge", "--abort"]);
    return conflicts;
  }
}

interface ClosedIssue {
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

function closedIssueOf(raw: unknown): ClosedIssue {
  const { number, title, state_reason: reason } = raw as Record<string, unknown>;
  if (typeof number !== "number" || typeof title !== "string") throw new Error("A blocker or sub-ticket has no number or title.");
  return { number, title, notPlanned: reason === "not_planned" };
}

/** Under `heading`, each closed issue with its merged PR's body, or why it has none; `none` if there are no issues. */
function mergedMarkdown(
  heading: string,
  none: string,
  issues: readonly ClosedIssue[],
  merged: readonly (MergedPr | undefined)[],
): string {
  const sections = issues.map((b, i) => {
    const pr = merged[i];
    if (pr === undefined) {
      return `\n---\n\n## #${b.number}: ${b.title}, closed${b.notPlanned ? " as not planned" : ""}, with no merged PR\n`;
    }
    return `\n---\n\n## #${b.number}: ${b.title}, merged by PR #${pr.number}: ${pr.title}\n\n${pr.url}\n\n${pr.body}\n`;
  });
  return `${heading}\n${issues.length === 0 ? `\n${none}\n` : ""}${sections.join("")}`;
}
