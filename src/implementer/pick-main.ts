// The pick's command line (pick.ts), for implementer.yml's pick and chain
// steps. It imports nothing outside Node, so it runs on bare Node 24 before
// the factory's packages are installed: a run with nothing to do installs
// nothing.
//
// Usage:
//   gh api --paginate --slurp "repos/$GH_REPO/issues?state=open&per_page=100" | jq 'add // []' \
//     | node "$FACTORY/src/implementer/pick-main.ts"
//     Reads every open issue on stdin and prints the pick as one line of
//     JSON: {"action":"build","ticket":<n>}, {"action":"decompose","spec":<n>}
//     or {"action":"nothing"}. Exits 1
//     on input that isn't a list of issues.
import { text } from "node:stream/consumers";
import { pick } from "./pick.ts";

try {
  const issues: unknown = JSON.parse(await text(process.stdin));
  if (!Array.isArray(issues)) throw new Error("The input is not a list of issues.");
  console.log(JSON.stringify(pick({ issues })));
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
}
