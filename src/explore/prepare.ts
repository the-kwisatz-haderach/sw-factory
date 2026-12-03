// Prepares what the explore task's agent reads (#69): the batch of Exploring
// tickets, each batched ticket's whole thread (earlier findings and the
// owner's answers included, so a re-explored ticket builds on them), and an
// empty output directory outside the checkout for the findings file. The
// checkout itself is left as it is: the session mounts it read-only whole.
// GitHub is only read here, through `gh` and whatever login the caller has:
// the job's GITHUB_TOKEN in CI, the owner's in a dry run. None of it reaches
// the sandbox.
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { exec } from "../exec.ts";

/** Marks a ticket as Exploring: the label the trigger, the batch and the claim share. */
export const EXPLORE_LABEL = "agent:explore";

/** At most this many tickets per run, so a run fits its timeout (§10). */
export const BATCH_CAP = 5;

export interface PrepareOptions {
  /** The target repo's checkout of its default branch. */
  readonly repoDir: string;
  /** Where the agent writes the findings file; anything in it is cleared. */
  readonly outDir: string;
  /** `owner/name`. */
  readonly repo: string;
  /** The factory checkout, for `scripts/ticket-thread`. */
  readonly factoryDir: string;
  /** The claimed tickets, in batch order. */
  readonly batch: readonly number[];
}

export interface ExploreContext {
  /** The commit the agent reads. */
  readonly headSha: string;
  /** Each batched ticket's thread as Markdown, in batch order. */
  readonly threads: readonly string[];
}

interface ListedIssue {
  readonly number: number;
  readonly createdAt: string;
}

/**
 * The run's batch: the open Exploring tickets, oldest first, at most
 * BATCH_CAP. `gh issue list` lists only issues, never PRs.
 */
export async function readBatch(repoDir: string, repo: string): Promise<number[]> {
  const listed = JSON.parse(
    await exec(repoDir, "gh", [
      "issue", "list", "--label", EXPLORE_LABEL, "--state", "open", "--limit", "1000",
      "--json", "number,createdAt", "--repo", repo,
    ]),
  ) as ListedIssue[];
  return listed
    .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt) || a.number - b.number)
    .slice(0, BATCH_CAP)
    .map((i) => i.number);
}

export async function prepareExploreContext(o: PrepareOptions): Promise<ExploreContext> {
  // A stale findings file must never be planned as this run's.
  await rm(o.outDir, { recursive: true, force: true });
  await mkdir(o.outDir, { recursive: true });

  const threads: string[] = [];
  for (const ticket of o.batch) {
    const issue = await exec(o.repoDir, "gh", [
      "issue", "view", String(ticket), "--repo", o.repo, "--json", "number,title,body,comments",
    ]);
    threads.push(await exec(o.repoDir, join(o.factoryDir, "scripts", "ticket-thread"), [], issue));
  }
  return { headSha: (await exec(o.repoDir, "git", ["rev-parse", "HEAD"])).trim(), threads };
}
