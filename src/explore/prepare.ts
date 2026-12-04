// Prepares what the explore task's agent reads (#69, #70): the batch of
// Exploring tickets, with architecture candidates split out, each batched
// ticket's whole thread (earlier findings and the owner's answers included,
// so a re-explored ticket builds on them), every open ticket's number and
// title (so duplicates are judged against the whole backlog), and an empty
// output directory outside the checkout for the findings file. The
// checkout itself is left as it is: the session mounts it read-only whole.
// GitHub is only read here, through `gh` and whatever login the caller has:
// the job's GITHUB_TOKEN in CI, the owner's in a dry run. None of it reaches
// the sandbox.
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { CANDIDATE_LABEL } from "../architecture-scan/plan.ts";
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
  /** Every open ticket, by number, the batch's own included: what a duplicate may name. */
  readonly openTickets: readonly OpenTicket[];
}

export interface OpenTicket {
  readonly number: number;
  readonly title: string;
}

interface ListedIssue {
  readonly number: number;
  readonly createdAt: string;
  readonly labels: readonly { readonly name: string }[];
}

export interface Batch {
  /** The open Exploring tickets to explore, oldest first, at most BATCH_CAP. */
  readonly batch: number[];
  /**
   * Every open Exploring architecture candidate, oldest first: never
   * explored, handed back to Needs human at the claim, and not counted
   * toward the cap.
   */
  readonly candidates: number[];
}

/** The run's batch, with the candidates split out. `gh issue list` lists only issues, never PRs. */
export async function readBatch(repoDir: string, repo: string): Promise<Batch> {
  const listed = (
    JSON.parse(
      await exec(repoDir, "gh", [
        "issue", "list", "--label", EXPLORE_LABEL, "--state", "open", "--limit", "1000",
        "--json", "number,createdAt,labels", "--repo", repo,
      ]),
    ) as ListedIssue[]
  ).toSorted((a, b) => a.createdAt.localeCompare(b.createdAt) || a.number - b.number);
  const isCandidate = (i: ListedIssue) => i.labels.some((l) => l.name === CANDIDATE_LABEL);
  return {
    batch: listed.filter((i) => !isCandidate(i)).slice(0, BATCH_CAP).map((i) => i.number),
    candidates: listed.filter(isCandidate).map((i) => i.number),
  };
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
  const openTickets = (
    JSON.parse(
      await exec(o.repoDir, "gh", ["issue", "list", "--state", "open", "--limit", "1000", "--json", "number,title", "--repo", o.repo]),
    ) as OpenTicket[]
  )
    .map(({ number, title }) => ({ number, title }))
    .toSorted((a, b) => a.number - b.number);
  return { headSha: (await exec(o.repoDir, "git", ["rev-parse", "HEAD"])).trim(), threads, openTickets };
}
