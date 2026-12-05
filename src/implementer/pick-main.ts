// The pick's command line (pick.ts), for implementer.yml's pick and chain
// steps. It imports nothing outside Node, so it runs on bare Node 24 before
// the factory's packages are installed: a run with nothing to do installs
// nothing.
//
// Usage:
//   gh api --paginate --slurp "repos/$GH_REPO/issues?state=open&per_page=100" | jq 'add // []' \
//     | node "$FACTORY/src/implementer/pick-main.ts"
//     Reads every open issue on stdin, and the repo's default branch from
//     DEFAULT_BRANCH, and prints the pick as one line of JSON:
//     {"action":"build","ticket":<n>,"spec":<n>|null,"base":"<branch>","prTarget":"<branch>","ready":[<n>…]},
//     {"action":"decompose","spec":<n>,"ready":[<n>…]} or
//     {"action":"nothing","ready":[<n>…]}. Exits 1 on input that isn't a
//     list of issues, or without DEFAULT_BRANCH.
import { text } from "node:stream/consumers";
import { pick } from "./pick.ts";

try {
  const defaultBranch = process.env["DEFAULT_BRANCH"];
  if (!defaultBranch) throw new Error("DEFAULT_BRANCH is not set.");
  const issues: unknown = JSON.parse(await text(process.stdin));
  if (!Array.isArray(issues)) throw new Error("The input is not a list of issues.");
  console.log(JSON.stringify(pick({ issues, defaultBranch })));
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
}
