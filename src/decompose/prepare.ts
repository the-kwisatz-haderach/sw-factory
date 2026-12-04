// Prepares what the decompose task's agent reads (#83): the claimed spec's
// whole thread (an earlier hand-back and the owner's answers included, so a
// spec sent back builds on them), every other open ticket's number and title
// (so a slice doesn't redo one), and an empty output directory outside the
// checkout for the tickets file. The checkout itself is left as it is: the
// session mounts it read-only whole. GitHub is only read here, through `gh`
// and whatever login the caller has: the job's GITHUB_TOKEN in CI, the
// owner's in a dry run. None of it reaches the sandbox.
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { exec } from "../exec.ts";
import type { OpenTicket } from "../explore/prepare.ts";

export type { OpenTicket };

export interface PrepareOptions {
  /** The target repo's checkout of its default branch. */
  readonly repoDir: string;
  /** Where the agent writes the tickets file; anything in it is cleared. */
  readonly outDir: string;
  /** `owner/name`. */
  readonly repo: string;
  /** The factory checkout, for `scripts/ticket-thread`. */
  readonly factoryDir: string;
  /** The claimed spec. */
  readonly spec: number;
}

export interface DecomposeContext {
  /** The commit the agent reads. */
  readonly headSha: string;
  /** The spec's thread as Markdown. */
  readonly thread: string;
  /** Every open ticket but the spec, by number. */
  readonly openTickets: readonly OpenTicket[];
}

export async function prepareDecomposeContext(o: PrepareOptions): Promise<DecomposeContext> {
  // A stale tickets file must never be filed as this run's.
  await rm(o.outDir, { recursive: true, force: true });
  await mkdir(o.outDir, { recursive: true });

  const issue = await exec(o.repoDir, "gh", [
    "issue", "view", String(o.spec), "--repo", o.repo, "--json", "number,title,body,comments",
  ]);
  const thread = await exec(o.repoDir, join(o.factoryDir, "scripts", "ticket-thread"), [], issue);
  const openTickets = (
    JSON.parse(
      await exec(o.repoDir, "gh", ["issue", "list", "--state", "open", "--limit", "1000", "--json", "number,title", "--repo", o.repo]),
    ) as OpenTicket[]
  )
    .filter(({ number }) => number !== o.spec)
    .map(({ number, title }) => ({ number, title }))
    .toSorted((a, b) => a.number - b.number);
  return { headSha: (await exec(o.repoDir, "git", ["rev-parse", "HEAD"])).trim(), thread, openTickets };
}
