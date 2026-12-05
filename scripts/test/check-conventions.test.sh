#!/usr/bin/env bash
set -u
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/lib.sh"
check="$here/../check-conventions"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT

# script <path> <content>: an executable file under the fixture root.
script() { mkdir -p "$(dirname "$tmp/$1")"; printf '%s\n' "$2" > "$tmp/$1"; chmod +x "$tmp/$1"; }
good_script='#!/usr/bin/env bash
# Usage: tool <arg>
set -euo pipefail
echo hi'
good_test='#!/usr/bin/env bash
. "$here/lib.sh"
finish'
script scripts/task/tool "$good_script"
script scripts/test/tool.test.sh "$good_test"
printf 'data\n' > "$tmp/scripts/task/table"
expect_status "a tree that follows the conventions passes" 0 "$check" "$tmp"

script scripts/task/no-usage '#!/usr/bin/env bash
set -euo pipefail'
expect_output "a script without a usage header is named" \
  "scripts/task/no-usage: no '# Usage:' line in its header" "$check" "$tmp"
rm "$tmp/scripts/task/no-usage"

script scripts/task/lax '#!/usr/bin/env bash
# Usage: lax
set -e'
expect_output "a script without strict mode is named" \
  "scripts/task/lax: no 'set -euo pipefail'" "$check" "$tmp"
rm "$tmp/scripts/task/lax"

script scripts/task/inert "$good_script"; chmod -x "$tmp/scripts/task/inert"
expect_output "a script that isn't executable is named" \
  "scripts/task/inert: has a shebang but isn't executable" "$check" "$tmp"
rm "$tmp/scripts/task/inert"

chmod +x "$tmp/scripts/task/table"
expect_output "an executable data file is named" \
  "scripts/task/table: executable but has no shebang" "$check" "$tmp"
chmod -x "$tmp/scripts/task/table"

script scripts/test/quiet.test.sh "$good_test"; chmod -x "$tmp/scripts/test/quiet.test.sh"
expect_output "a test file that isn't executable is named" \
  "scripts/test/quiet.test.sh: has a shebang but isn't executable" "$check" "$tmp"
rm "$tmp/scripts/test/quiet.test.sh"

script scripts/test/bare.test.sh '#!/usr/bin/env bash
echo ok'
expect_output "a test file that skips lib.sh and finish is named" \
  "$(printf '%s\n' "scripts/test/bare.test.sh: doesn't source lib.sh" "scripts/test/bare.test.sh: doesn't end with 'finish'")" \
  "$check" "$tmp"
expect_status "any violation fails" 1 "$check" "$tmp"
rm "$tmp/scripts/test/bare.test.sh"

# skill <name> <frontmatter>: skills/<name>/SKILL.md under the fixture root.
skill() { mkdir -p "$tmp/skills/$1"; printf -- '---\n%s\n---\n\n# Body\n' "$2" > "$tmp/skills/$1/SKILL.md"; }
skill task 'name: task
description: A task skill.
disable-model-invocation: true'
skill vendored 'name: vendored
description: A vendored factory skill.'
printf 'upstream\n' > "$tmp/skills/vendored/UPSTREAM.md"
expect_status "a task skill and a vendored skill that follow the conventions pass" 0 "$check" "$tmp"

skill misnamed 'name: other
description: A skill.
disable-model-invocation: true'
expect_output "a skill whose name isn't its directory is named" \
  "skills/misnamed/SKILL.md: name isn't 'misnamed'" "$check" "$tmp"
rm -r "$tmp/skills/misnamed"

skill invocable 'name: invocable
description: A factory-owned skill the model could call.'
expect_output "a factory-owned skill that the model can invoke is named" \
  "skills/invocable/SKILL.md: factory-owned (no UPSTREAM.md) but lacks 'disable-model-invocation: true'" \
  "$check" "$tmp"
rm -r "$tmp/skills/invocable"


# markdown <path> <content>: a markdown file under the fixture root.
markdown() { mkdir -p "$(dirname "$tmp/$1")"; printf '%s\n' "$2" > "$tmp/$1"; }
markdown docs/tables.md '# Two tables

| a | b |
| --- | --- |
| 1 | 2 |

Text between.

| c |
|:-:|
| 3 |

```
| not | a table |

| still | in the fence |
```'
markdown README.md '| x |
|---|
| 1 |'
expect_status "separate tables, and table rows in a code fence, pass" 0 "$check" "$tmp"

markdown docs/split.md '| item | note |
| --- | --- |
| 1 | one |

| 2 | two |
| 3 | three |'
expect_output "a blank line that splits a table is named" \
  "docs/split.md:5: table row after a blank line with no header separator under it: a blank line splits the table" \
  "$check" "$tmp"
rm "$tmp/docs/split.md"

markdown skills/task/REF.md '| a |
|---|

| b |'
expect_output "a split table at the end of a skill file is named" \
  "skills/task/REF.md:4: table row after a blank line with no header separator under it: a blank line splits the table" \
  "$check" "$tmp"
rm "$tmp/skills/task/REF.md"
# GitHub writes: decide in a script, act in the workflow (CODING_STANDARDS.md).
# writer <path> <body>: a script that follows the other conventions.
writer() { script "$1" "$(printf '#!/usr/bin/env bash\n# Usage: writer\nset -euo pipefail\n%s' "$2")"; }
writes='gh issue create --title t --body b
gh pr comment 1 --body b
gh issue edit 1 --add-label x
gh label create x --color 000000
gh release upload v1 file
gh secret set NAME -R o/r
gh variable delete NAME
gh repo edit o/r --add-topic x
gh workflow run factory.yml
gh run rerun 1
gh project item-edit --id x
gh api -X POST repos/o/r/issues
gh api --method PATCH repos/o/r/issues/1
gh api repos/o/r/issues -f title=t
gh api repos/o/r/labels --input body.json'
while IFS= read -r command; do
  writer scripts/task/write "$command"
  expect_output "a GitHub write is named: $command" \
    "scripts/task/write:4: writes to GitHub; decide in a script and act in the workflow, or allowlist it in check-conventions" \
    "$check" "$tmp"
done <<< "$writes"
rm "$tmp/scripts/task/write"

writer scripts/task/split 'gh api "repos/o/r/contents/x" \
  -f branch=b \
  -f content=c'
expect_output "a write whose fields sit on continuation lines is named at its first line" \
  "scripts/task/split:4: writes to GitHub; decide in a script and act in the workflow, or allowlist it in check-conventions" \
  "$check" "$tmp"
rm "$tmp/scripts/task/split"

writer scripts/task/mutate 'gh api graphql -f id=x -f query='"'"'
  mutation($id: ID!) { deleteProjectV2Item(input: {itemId: $id}) { clientMutationId } }'"'"
expect_output "a GraphQL mutation is named" \
  "scripts/task/mutate:4: writes to GitHub; decide in a script and act in the workflow, or allowlist it in check-conventions" \
  "$check" "$tmp"
rm "$tmp/scripts/task/mutate"

writer scripts/task/read '# Values go to `gh secret set` on stdin.
gh issue list -R o/r --label x --json number
gh issue view 1 --json body
gh pr list --state open
gh api repos/o/r/issues --paginate
gh api -X GET search/issues -f q=x
gh api --method=GET search/issues -F per_page=100
gh api graphql -f query='"'"'query { viewer { login } }'"'"'
gh run download 1 -D out
gh label list --json name'
expect_status "GitHub reads, and a comment naming a write, pass" 0 "$check" "$tmp"
rm "$tmp/scripts/task/read"

writer scripts/opt-in 'gh pr create --title t --body b'
printf '#!/usr/bin/env bash\n. "$here/lib.sh"\ngh issue create --title t\nfinish\n' > "$tmp/scripts/test/stub.test.sh"; chmod +x "$tmp/scripts/test/stub.test.sh"
expect_status "an allowlisted script and a test file may write" 0 "$check" "$tmp"
rm "$tmp/scripts/opt-in" "$tmp/scripts/test/stub.test.sh"

# Factory names: a branch prefix is spelled only in the registry (names.json).
printf '{"branches": {"issue": "agent/issue-", "spec": "agent/spec-"}}\n' > "$tmp/names.json"
writer scripts/task/branch 'branch="agent/issue-$1"'
expect_output "a branch-prefix literal in a script is named, with the registry key to use" \
  "scripts/task/branch:4: spells the branch prefix 'agent/issue-'; read it from the registry as branches.issue (scripts/names)" \
  "$check" "$tmp"
writer scripts/task/branch 'branch="$("$here/../names" branches.issue)$1"'
expect_status "the same script reading the prefix through the helper passes" 0 "$check" "$tmp"
writer scripts/task/branch '# Reads the <n> of an agent/issue-<n> branch.
branch="$1"'
expect_status "a comment naming a prefix passes" 0 "$check" "$tmp"
writer scripts/task/branch 'branch="agent/fix-$1"'
expect_output "an unregistered prefix in a script is named" \
  "scripts/task/branch:4: spells the branch prefix 'agent/fix-', which isn't registered; add it to names.json and read it from there" \
  "$check" "$tmp"
rm "$tmp/scripts/task/branch"

# put <path> <content>: a plain file under the fixture root.
put() { mkdir -p "$(dirname "$tmp/$1")"; printf '%s\n' "$2" > "$tmp/$1"; }
put src/task/pick.ts '// The spec'"'"'s branch, agent/spec-<n>.
export const integrationBranch = (spec: number) => `agent/spec-${spec}`;'
expect_output "a branch-prefix literal in a TypeScript source is named" \
  "src/task/pick.ts:2: spells the branch prefix 'agent/spec-'; read it from the registry as branches.spec (src/names.ts)" \
  "$check" "$tmp"
rm "$tmp/src/task/pick.ts"

put .github/workflows/review.yml "jobs:
  review:
    if: startsWith(github.event.pull_request.head.ref, 'agent/issue-') || startsWith(github.event.pull_request.head.ref, 'agent/spec-')"
expect_status "registered prefixes in a workflow pass" 0 "$check" "$tmp"
put .github/workflows/review.yml "jobs:
  review:
    if: startsWith(github.event.pull_request.head.ref, 'agent/isue-')"
expect_output "an unregistered prefix in a workflow is named" \
  ".github/workflows/review.yml:3: the branch prefix 'agent/isue-' isn't registered in names.json" \
  "$check" "$tmp"
rm "$tmp/.github/workflows/review.yml"

script scripts/test/branch.test.sh '#!/usr/bin/env bash
. "$here/lib.sh"
expect_output "a branch" agent/issue-1 echo agent/issue-1
finish'
put src/task/pick.test.ts 'assert.equal(integrationBranch(4), "agent/spec-4");'
expect_status "test files, and the registry itself, may spell a prefix" 0 "$check" "$tmp"
rm "$tmp/scripts/test/branch.test.sh" "$tmp/src/task/pick.test.ts"

# Routes are common words, so a route is a literal only in a route position:
# a case arm on a route, or a comparison with one.
printf '{"branches": {"issue": "agent/issue-"}, "routes": {"done": "done", "needsHuman": "needs-human"}}\n' > "$tmp/names.json"
writer scripts/task/chain 'case "$route" in
  done|needs-human) echo yes ;;
esac'
expect_output "a stray route list in a script is named, each route with its key" \
  "$(printf '%s\n' \
    "scripts/task/chain:5: spells the route 'done'; read it from the registry as routes.done (scripts/names)" \
    "scripts/task/chain:5: spells the route 'needs-human'; read it from the registry as routes.needsHuman (scripts/names)")" \
  "$check" "$tmp"
writer scripts/task/chain 'grep -qxF -- "$route" <<< "$("$here/../names" routes)" && echo yes'
expect_status "the same script reading the routes through the helper passes" 0 "$check" "$tmp"
writer scripts/task/chain '# Chains after done or needs-human.
case "$outcome" in
  done|needs-human) echo "the run is done" ;;
esac
for f in *; do echo "$f"; done
[ "$decision" = "needs-human" ] && echo done'
expect_status "prose, and the same words off a route, pass" 0 "$check" "$tmp"
writer scripts/task/chain 'for r in done needs-human; do echo "$r"; done'
expect_output "a list of two routes as bare words is named, whatever its subject" \
  "$(printf '%s\n' \
    "scripts/task/chain:4: spells the route 'done'; read it from the registry as routes.done (scripts/names)" \
    "scripts/task/chain:4: spells the route 'needs-human'; read it from the registry as routes.needsHuman (scripts/names)")" \
  "$check" "$tmp"
writer scripts/task/chain 'echo "the run is done, or needs-human"
echo "done needs-human"
while read -r r; do echo done; done
[ "$decision" = "needs-human" ] && echo done'
expect_status "prose in a string, and a route word with no other beside it, pass" 0 "$check" "$tmp"
writer scripts/task/chain 'if [ "${ROUTE:-}" = "needs-human" ]; then echo yes; fi
case "$route" in failed) exit 1 ;; esac'
expect_output "a comparison with a route is named; a word the registry has no route for isn't" \
  "scripts/task/chain:4: spells the route 'needs-human'; read it from the registry as routes.needsHuman (scripts/names)" \
  "$check" "$tmp"
rm "$tmp/scripts/task/chain"

put src/task/route.ts 'if (broken) return { route: "failed" };
return { route: "done", problems: [] };'
expect_output "a route literal in a TypeScript source is named" \
  "src/task/route.ts:2: spells the route 'done'; read it from the registry as routes.done (src/names.ts)" \
  "$check" "$tmp"
put src/task/route.ts 'export const ENDED = ["done", "needs-human"];'
expect_output "a list of two quoted routes in a TypeScript source is named" \
  "$(printf '%s\n' \
    "src/task/route.ts:1: spells the route 'done'; read it from the registry as routes.done (src/names.ts)" \
    "src/task/route.ts:1: spells the route 'needs-human'; read it from the registry as routes.needsHuman (src/names.ts)")" \
  "$check" "$tmp"
rm "$tmp/src/task/route.ts"

put .github/workflows/implementer.yml "jobs:
  implement:
    steps:
      - if: steps.outcome.outputs.route == 'done' || steps.outcome.outputs.route == 'needs-human'
        run: if [ \"\$ROUTE\" = needs-human ]; then echo done; fi"
expect_status "registered routes in a workflow pass" 0 "$check" "$tmp"
put .github/workflows/implementer.yml "jobs:
  implement:
    steps:
      - if: steps.outcome.outputs.route == 'needs-humans'"
expect_output "an unregistered route in a workflow is named" \
  ".github/workflows/implementer.yml:4: the route 'needs-humans' isn't registered in names.json" \
  "$check" "$tmp"
rm "$tmp/.github/workflows/implementer.yml"

# Factory names: a label is spelled only in the registry, which holds an
# object per label (with opt-in's description and colour).
printf '%s\n' '{"branches": {"issue": "agent/issue-", "spec": "agent/spec-"},
  "labels": {"ready": {"name": "agent:ready", "color": "0e8a16", "description": "Queued"}}}' > "$tmp/names.json"
writer scripts/task/claim 'gh_remove="agent:ready"'
expect_output "a label literal in a script is named, with the registry key to use" \
  "scripts/task/claim:4: spells the label 'agent:ready'; read it from the registry as labels.ready (scripts/names)" \
  "$check" "$tmp"
writer scripts/task/claim 'gh_remove="$("$here/../names" labels.ready)"'
expect_status "the same script reading the label through the helper passes" 0 "$check" "$tmp"
rm "$tmp/scripts/task/claim"
put src/task/plan.ts 'export const queue = "agent:ready";'
expect_output "a label literal in a TypeScript source is named" \
  "src/task/plan.ts:1: spells the label 'agent:ready'; read it from the registry as labels.ready (src/names.ts)" \
  "$check" "$tmp"
rm "$tmp/src/task/plan.ts"
put .github/workflows/implementer.yml "jobs:
  implement:
    if: github.event.label.name == 'agent:ready'"
expect_status "a registered label in a workflow passes" 0 "$check" "$tmp"
put .github/workflows/implementer.yml "jobs:
  implement:
    if: github.event.label.name == 'agent:redy'"
expect_output "a misspelled or unregistered label in a workflow is named" \
  ".github/workflows/implementer.yml:3: the label 'agent:redy' isn't registered in names.json" \
  "$check" "$tmp"
rm "$tmp/.github/workflows/implementer.yml"

finish
