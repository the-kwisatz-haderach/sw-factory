// Prepares what the architecture scan's agent reads (#49): the checkout's
// full git history, for its hot spots, and an empty output directory outside
// the checkout for the candidates file. The checkout itself is left as it is:
// the session mounts it read-only whole.
import { mkdir, rm } from "node:fs/promises";
import { exec } from "../exec.ts";

export interface PrepareOptions {
  /** The target repo's checkout of its default branch. */
  readonly repoDir: string;
  /** Where the agent writes the candidates file; anything in it is cleared. */
  readonly outDir: string;
}

export interface ScanContext {
  /** The commit the scan reads. */
  readonly headSha: string;
}

export async function prepareScanContext(o: PrepareOptions): Promise<ScanContext> {
  const git = async (...args: string[]) => (await exec(o.repoDir, "git", args)).trim();

  // A checkout made with a depth (actions/checkout's default is 1) has no
  // hot spots to find.
  if ((await git("rev-parse", "--is-shallow-repository")) === "true") await git("fetch", "-q", "--unshallow");

  // A stale candidates file must never be planned as this run's.
  await rm(o.outDir, { recursive: true, force: true });
  await mkdir(o.outDir, { recursive: true });

  return { headSha: await git("rev-parse", "HEAD") };
}
