#!/usr/bin/env bash
set -u
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/lib.sh"
to_apply="$here/../explore/to-apply"

tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
write() { jq -nc --argjson t "$1" --arg add "$2" '{ticket: $t, comment: "## Exploration finding", remove: "agent:in-progress", add: $add}'; }
jq -s . <(write 7 agent:ready) <(write 9 agent:needs-human) > "$tmp/both.json"
jq '.[:1]' "$tmp/both.json" > "$tmp/ready.json"

# run <planned file> <batch>: the exit status and the decision, compact.
run() { local out; out="$("$to_apply" "$1" "$2" 2> /dev/null)"; echo "exit $? $(jq -c . <<< "${out:-null}")"; }

expect_output "a move to Ready and one to Needs human: both applied, in order, and counted" \
'exit 0 {"writes":[{"ticket":7,"comment":"## Exploration finding","remove":"agent:in-progress","add":"agent:ready"},{"ticket":9,"comment":"## Exploration finding","remove":"agent:in-progress","add":"agent:needs-human"}],"summary":"Posted 2 findings: 1 to Ready, 1 to Needs human."}' \
  run "$tmp/both.json" '[7, 9]'
expect_output "one easy call: singular" '"Posted 1 finding: 1 to Ready, 0 to Needs human."' \
  sh -c '"$1" "$2" "[7]" | jq .summary' _ "$to_apply" "$tmp/ready.json"

# Anything but a comment and a move out of In progress, on a claimed ticket,
# is refused before a single write.
jq '.[0].close = true' "$tmp/both.json" > "$tmp/close.json"
expect_output "a close: refused" "exit 2 null" run "$tmp/close.json" '[7, 9]'
jq '.[0].state_reason = "not_planned"' "$tmp/both.json" > "$tmp/state.json"
expect_output "any other key: refused" "exit 2 null" run "$tmp/state.json" '[7, 9]'
jq '.[1].add = "agent:failed"' "$tmp/both.json" > "$tmp/failed.json"
expect_output "a move to an unknown label: refused" "exit 2 null" run "$tmp/failed.json" '[7, 9]'
jq '.[1].remove = "agent:review"' "$tmp/both.json" > "$tmp/review.json"
expect_output "a move out of anything but In progress: refused" "exit 2 null" run "$tmp/review.json" '[7, 9]'
expect_output "a ticket outside the batch: refused" "exit 2 null" run "$tmp/both.json" '[7]'
jq '.[1].ticket = 7' "$tmp/both.json" > "$tmp/twice.json"
expect_output "one ticket written twice: refused" "exit 2 null" run "$tmp/twice.json" '[7, 9]'
jq '.[0].comment = ""' "$tmp/both.json" > "$tmp/empty.json"
expect_output "an empty comment: refused" "exit 2 null" run "$tmp/empty.json" '[7, 9]'
echo '{}' > "$tmp/object.json"
expect_output "not a list: refused" "exit 2 null" run "$tmp/object.json" '[7, 9]'
expect_output "no planned-writes file: refused" "exit 2 null" run "$tmp/absent.json" '[7, 9]'
expect_output "a batch that isn't a list of numbers: refused" "exit 2 null" run "$tmp/both.json" '7 9'
finish
