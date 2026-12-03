// Prepares what the architecture scan's agent reads (#49): the checkout's
// full git history, for its hot spots, the last closed architecture
// candidates, so it doesn't re-suggest them, and an empty output directory
// outside the checkout for the candidates file. The checkout itself is left
// as it is: the session mounts it read-only whole. GitHub is only read here,
// through `gh` and whatever login the caller has: the job's GITHUB_TOKEN in
// CI, the owner's in a dry run. None of it reaches the sandbox.
import { mkdir, rm } from "node:fs/promises";
import { exec } from "../exec.ts";
import { CANDIDATE_LABEL } from "./plan.ts";

export interface PrepareOptions {
  /** The target repo's checkout of its default branch. */
  readonly repoDir: string;
  /** Where the agent writes the candidates file; anything in it is cleared. */
  readonly outDir: string;
  /** `owner/name`, for the closed candidates. */
  readonly repo: string;
}

/** An architecture candidate the owner closed: done, or rejected. */
export interface ClosedCandidate {
  readonly number: number;
  readonly title: string;
  /** "completed", "not planned" or "duplicate", as GitHub names it. */
  readonly reason: string;
}

/** How many closed candidates the agent is told about (#49). */
export const CLOSED_CANDIDATES_CAP = 20;

export interface ScanContext {
  /** The commit the scan reads. */
  readonly headSha: string;
  /** The most recently closed first, at most CLOSED_CANDIDATES_CAP. */
  readonly closedCandidates: readonly ClosedCandidate[];
}

export async function prepareScanContext(o: PrepareOptions): Promise<ScanContext> {
  const git = async (...args: string[]) => (await exec(o.repoDir, "git", args)).trim();

  // A checkout made with a depth (actions/checkout's default is 1) has no
  // hot spots to find.
  if ((await git("rev-parse", "--is-shallow-repository")) === "true") await git("fetch", "-q", "--unshallow");

  // A stale candidates file must never be planned as this run's.
  await rm(o.outDir, { recursive: true, force: true });
  await mkdir(o.outDir, { recursive: true });

  return { headSha: await git("rev-parse", "HEAD"), closedCandidates: await readClosedCandidates(o) };
}

interface ListedIssue {
  readonly number: number;
  readonly title: string;
  readonly stateReason: string;
  readonly closedAt: string;
}

async function readClosedCandidates(o: PrepareOptions): Promise<ClosedCandidate[]> {
  // `gh issue list` orders by creation, not closing, so all are read and
  // sorted here. At most two are filed every other day: a few hundred a year.
  const listed = JSON.parse(
    await exec(o.repoDir, "gh", [
      "issue", "list", "--repo", o.repo, "--label", CANDIDATE_LABEL, "--state", "closed",
      "--limit", "1000", "--json", "number,title,stateReason,closedAt",
    ]),
  ) as ListedIssue[];
  return listed
    .toSorted((a, b) => b.closedAt.localeCompare(a.closedAt))
    .slice(0, CLOSED_CANDIDATES_CAP)
    .map((i) => ({ number: i.number, title: i.title, reason: i.stateReason.toLowerCase().replace(/_/g, " ") }));
}
