#!/usr/bin/env bash
set -u
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/lib.sh"
file="$here/../decompose/file"

# The plan is src/decompose/plan.ts's, tested there. This pins the writer:
# per ticket, in the plan's order, create it, make it a sub-issue of the spec
# by its database id, add each blocking edge by the blocker's database id,
# and only then label it `agent:ready`; then comment on the spec and move it.
# It stops at the first write GitHub refuses. A fake gh first on the PATH logs
# its arguments and what it read on stdin, answers an issue create with a
# number from 101 and a database id from 9001, and fails the call whose
# arguments contain FAIL_ON.
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/bin"
cat > "$tmp/bin/gh" <<'SH'
#!/usr/bin/env bash
case "$*" in
  *--input*|*--body-file*) echo "gh $* <<< $(cat)" >> "$LOG" ;;
  *) echo "gh $*" >> "$LOG" ;;
esac
if [ -n "${FAIL_ON:-}" ] && [[ "$*" == *"$FAIL_ON"* ]]; then echo "HTTP 422" >&2; exit 1; fi
if [ "$*" = "api -X POST repos/o/r/issues --input -" ]; then
  n=$(( $(cat "$COUNT" 2> /dev/null || echo 0) + 1 )); echo "$n" > "$COUNT"
  echo "{\"id\": $((9000 + n)), \"number\": $((100 + n)), \"node_id\": \"I_x\"}"
fi
SH
chmod +x "$tmp/bin/gh"
run() { : > "$tmp/log"; rm -f "$tmp/count"; env LOG="$tmp/log" COUNT="$tmp/count" GH_REPO=o/r PATH="$tmp/bin:$PATH" "$@" "$file" "$tmp/plan.json"; }

cat > "$tmp/plan.json" <<'JSON'
{"ok": true, "spec": 40, "tickets": [
  {"title": "Add the model", "body": "## Parent\n\n#40\n\nModel.\n", "blockedBy": []},
  {"title": "Add the API", "body": "## Parent\n\n#40\n\nAPI.\n", "blockedBy": [1]},
  {"title": "Add the UI", "body": "## Parent\n\n#40\n\nUI.\n", "blockedBy": [1, 2]}
], "comment": "## Decomposed", "remove": "agent:in-progress", "add": "agent:spec"}
JSON
expect_output "prints each ticket as it is filed, then the spec's move and a summary" "$(printf '%s\n' \
  "Filed #101: Add the model" "Filed #102: Add the API, blocked by #101" "Filed #103: Add the UI, blocked by #101, #102" \
  "Spec #40: agent:in-progress -> agent:spec." "Filed 3 sub-tickets of #40: #101, #102, #103.")" run
expect_output "creates, links, edges by database id, then labels, ticket by ticket; then the spec" "$(printf '%s\n' \
  'gh api -X POST repos/o/r/issues --input - <<< {"title":"Add the model","body":"## Parent\n\n#40\n\nModel.\n"}' \
  "gh api -X POST repos/o/r/issues/40/sub_issues -F sub_issue_id=9001" \
  "gh issue edit 101 --add-label agent:ready" \
  'gh api -X POST repos/o/r/issues --input - <<< {"title":"Add the API","body":"## Parent\n\n#40\n\nAPI.\n"}' \
  "gh api -X POST repos/o/r/issues/40/sub_issues -F sub_issue_id=9002" \
  "gh api -X POST repos/o/r/issues/102/dependencies/blocked_by -F issue_id=9001" \
  "gh issue edit 102 --add-label agent:ready" \
  'gh api -X POST repos/o/r/issues --input - <<< {"title":"Add the UI","body":"## Parent\n\n#40\n\nUI.\n"}' \
  "gh api -X POST repos/o/r/issues/40/sub_issues -F sub_issue_id=9003" \
  "gh api -X POST repos/o/r/issues/103/dependencies/blocked_by -F issue_id=9001" \
  "gh api -X POST repos/o/r/issues/103/dependencies/blocked_by -F issue_id=9002" \
  "gh issue edit 103 --add-label agent:ready" \
  "gh issue comment 40 --body-file - <<< ## Decomposed" \
  "gh issue edit 40 --remove-label agent:in-progress --add-label agent:spec")" cat "$tmp/log"

# A refused edge leaves its ticket unlabelled, so the pick never builds a
# ticket missing a blocker, and nothing after it is written.
expect_status "a refused write fails the run" 1 run FAIL_ON="issues/102/dependencies"
expect_output "and the first refused write stops the rest" "$(printf '%s\n' \
  'gh api -X POST repos/o/r/issues --input - <<< {"title":"Add the model","body":"## Parent\n\n#40\n\nModel.\n"}' \
  "gh api -X POST repos/o/r/issues/40/sub_issues -F sub_issue_id=9001" \
  "gh issue edit 101 --add-label agent:ready" \
  'gh api -X POST repos/o/r/issues --input - <<< {"title":"Add the API","body":"## Parent\n\n#40\n\nAPI.\n"}' \
  "gh api -X POST repos/o/r/issues/40/sub_issues -F sub_issue_id=9002" \
  "gh api -X POST repos/o/r/issues/102/dependencies/blocked_by -F issue_id=9001")" cat "$tmp/log"
expect_status "a refused create fails the run too" 1 run FAIL_ON="repos/o/r/issues --input"
expect_output "before any link" 1 grep -c . "$tmp/log"

cat > "$tmp/plan.json" <<'JSON'
{"ok": true, "spec": 40, "tickets": [], "comment": "## Not decomposed\n\nWhy?", "remove": "agent:in-progress", "add": "agent:needs-human"}
JSON
expect_output "a hand-back files nothing: it comments and moves the spec" "$(printf '%s\n' \
  "Spec #40: agent:in-progress -> agent:needs-human." "Handed spec #40 back to Needs human; filed nothing.")" run
expect_output "comment first, then the move" "$(printf '%s\n' \
  "gh issue comment 40 --body-file - <<< ## Not decomposed" "" "Why?" \
  "gh issue edit 40 --remove-label agent:in-progress --add-label agent:needs-human")" cat "$tmp/log"

for bad in 'not json' '{"ok": false, "problems": ["x"]}' '{"ok": true, "spec": "40", "tickets": [], "comment": "c", "remove": "r", "add": "a"}' \
  '{"ok": true, "spec": 40, "tickets": [{"title": "T", "body": "B", "blockedBy": ["1"]}], "comment": "c", "remove": "r", "add": "a"}'; do
  echo "$bad" > "$tmp/plan.json"
  expect_status "a plan that isn't one is refused: $bad" 2 run
  expect_output "before any call" "" cat "$tmp/log"
done
expect_status "no plan file is refused" 2 env LOG="$tmp/log" PATH="$tmp/bin:$PATH" "$file"
finish
