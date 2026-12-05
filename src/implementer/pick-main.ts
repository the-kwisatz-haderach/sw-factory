// The pick's command line (pick.ts), for implementer.yml's pick and chain
// steps. It imports nothing outside Node, so it runs on bare Node 24 before
// the factory's packages are installed: a run with nothing to do installs
// nothing.
//
// Usage:
//   gh api --paginate --slurp "repos/$GH_REPO/pulls?state=open&per_page=100" | jq 'add // []' > open-prs.json
//   gh api --paginate --slurp "repos/$GH_REPO/issues?state=open&per_page=100" | jq 'add // []' \
//     | node "$FACTORY/src/implementer/pick-main.ts" open-prs.json
//     Reads every open issue on stdin, every open PR from the file named, and
//     the repo's default branch from DEFAULT_BRANCH, and prints the pick as
//     one line of JSON:
//     {"action":"finish","spec":<n>,"base":"agent/spec-<n>","prTarget":"<default>","queue":"agent:spec"|"agent:ready","ready":[<n>…]},
//     {"action":"decompose","spec":<n>,"ready":[<n>…]},
//     {"action":"build","ticket":<n>,"spec":<n>|null,"base":"<branch>","prTarget":"<branch>","ready":[<n>…]}
//     or {"action":"nothing","ready":[<n>…]}. Exits 1 on input that isn't a
//     list of issues or of PRs, or without DEFAULT_BRANCH.
import { readFile } from "node:fs/promises";
import { text } from "node:stream/consumers";
import { pick } from "./pick.ts";

try {
  const defaultBranch = process.env["DEFAULT_BRANCH"];
  if (!defaultBranch) throw new Error("DEFAULT_BRANCH is not set.");
  const prsFile = process.argv[2];
  if (!prsFile) throw new Error("No open-PR file named.");
  const issues: unknown = JSON.parse(await text(process.stdin));
  if (!Array.isArray(issues)) throw new Error("The input is not a list of issues.");
  const openPrs: unknown = JSON.parse(await readFile(prsFile, "utf8"));
  if (!Array.isArray(openPrs)) throw new Error(`${prsFile} is not a list of PRs.`);
  console.log(JSON.stringify(pick({ issues, defaultBranch, openPrs })));
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
}
