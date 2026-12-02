// Prepares what the implementer's agent reads (docs/factory-design.md §7),
// with the factory's scripts, in the target repo's checkout: the ticket's
// branch, the run and output directories, and the commit identity. GitHub is
// only read here, through `gh` and whatever login the caller has: the job's
// GITHUB_TOKEN in CI, the owner's in a dry run. None of it reaches the sandbox.
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { exec } from "../exec.ts";
import { OUT_DIR, RUN_DIR } from "../run-dirs.ts";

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

  return { baseSha };
}
