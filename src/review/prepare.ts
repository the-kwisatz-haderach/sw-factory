// Prepares what the review agent reads (docs/factory-design.md §8), with the
// factory's scripts, in the PR head's checkout. GitHub is only read here,
// through `gh` and whatever login the caller has: the job's read-only token in
// CI, the owner's in a dry run. None of it reaches the sandbox.
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { exec } from "../exec.ts";
import { OUT_DIR, RUN_DIR } from "../run-dirs.ts";

export interface PrepareOptions {
  /** The factory plugin checkout, for its scripts. */
  readonly factoryDir: string;
  /** The PR head's checkout. */
  readonly repoDir: string;
  readonly pr: number;
  readonly headRef: string;
  /** The base branch's tip, whose config the review is held to. */
  readonly baseTip: string;
  /** Where `diff-lines.tsv` goes, for the post job. */
  readonly verdictDir: string;
}

export interface ReviewContext {
  readonly ticket: number;
  readonly mergeBase: string;
  /** The repo's git dir (a linked worktree's main one), read-only to the agent. */
  readonly gitDir: string;
}

export async function prepareReviewContext(o: PrepareOptions): Promise<ReviewContext> {
  const script = (path: string) => join(o.factoryDir, "scripts", path);
  const run = (file: string, args: readonly string[], input?: string) => exec(o.repoDir, file, args, input);

  // The PR can't rewrite the standards it is reviewed against, or the tools
  // the reviewer loads; the diff still shows what it does to them.
  await run(script("review/restore-base-config"), [o.baseTip]);
  const mergeBase = (await run("git", ["merge-base", o.baseTip, "HEAD"])).trim();

  // Both directories are git-ignored for this checkout only.
  const runDir = join(o.repoDir, RUN_DIR);
  await mkdir(runDir, { recursive: true });
  await mkdir(join(o.repoDir, OUT_DIR), { recursive: true });
  // --git-path: a linked worktree (the dry run's) shares the main repo's excludes.
  const exclude = resolve(o.repoDir, (await run("git", ["rev-parse", "--git-path", "info/exclude"])).trim());
  await mkdir(dirname(exclude), { recursive: true });
  await appendFile(exclude, `/${RUN_DIR}/\n/${OUT_DIR}/\n`);

  const body = await run("gh", ["pr", "view", String(o.pr), "--json", "body", "--jq", '.body // ""']);
  await writeFile(join(runDir, "pr-body.md"), body);
  let ticket: number;
  try {
    ticket = Number((await run(script("review/ticket-of"), [join(runDir, "pr-body.md"), o.headRef])).trim());
  } catch {
    throw new Error("Neither the PR body nor the branch names a ticket.");
  }
  const issue = await run("gh", ["issue", "view", String(ticket), "--json", "number,title,body,comments"]);
  await writeFile(join(runDir, "ticket.md"), await run(script("ticket-thread"), [], issue));

  const diff = await run("git", ["diff", mergeBase, "HEAD"]);
  await writeFile(join(runDir, "diff.patch"), diff);
  await mkdir(o.verdictDir, { recursive: true });
  await writeFile(join(o.verdictDir, "diff-lines.tsv"), await run(script("review/diff-lines"), [], diff));

  const gitDir = resolve(o.repoDir, (await run("git", ["rev-parse", "--git-common-dir"])).trim());
  return { ticket, mergeBase, gitDir };
}
