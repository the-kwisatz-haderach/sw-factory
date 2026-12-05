// The pick's snapshot (pick.ts) as a dry run reads it: every open issue and
// PR and the default branch, through `gh` under the owner's login, the same
// reads as implementer.yml's "Pick the next job". The implementer's and
// decompose's dry runs both pick from it. Only reads.
import { exec } from "../exec.ts";
import type { Snapshot } from "./pick.ts";

/** Reads <repo>'s snapshot, asking `gh` in <dir>, a clone of it. */
export async function readSnapshot(dir: string, repo: string): Promise<Snapshot> {
  const pages = async (what: string) => {
    const read: unknown = JSON.parse(await exec(dir, "gh", ["api", "--paginate", "--slurp", `repos/${repo}/${what}?state=open&per_page=100`]));
    if (!Array.isArray(read)) throw new Error(`gh api returned no pages of ${what}.`);
    return read.flat() as unknown[];
  };
  const issues = await pages("issues");
  const openPrs = await pages("pulls");
  const defaultBranch = (await exec(dir, "gh", ["repo", "view", "--json", "defaultBranchRef", "--jq", ".defaultBranchRef.name"])).trim();
  return { issues, openPrs, defaultBranch };
}
