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

# A split-out architecture candidate is handed back from Exploring to Needs
# human, and only a candidate may be.
# run3 <planned file> <batch> <candidates>: as run, with the candidates.
run3() { local out; out="$("$to_apply" "$1" "$2" "$3" 2> /dev/null)"; echo "exit $? $(jq -c . <<< "${out:-null}")"; }
back() { jq -nc --argjson t "$1" '{ticket: $t, comment: "## Not explored", remove: "agent:explore", add: "agent:needs-human"}'; }
jq -s . <(back 6) <(back 12) > "$tmp/backs.json"
expect_output "two candidates handed back: applied, in order, and counted" \
'exit 0 {"writes":[{"ticket":6,"comment":"## Not explored","remove":"agent:explore","add":"agent:needs-human"},{"ticket":12,"comment":"## Not explored","remove":"agent:explore","add":"agent:needs-human"}],"summary":"Handed back 2 architecture candidates to Needs human."}' \
  run3 "$tmp/backs.json" '[]' '[6, 12]'
jq '.[:1]' "$tmp/backs.json" > "$tmp/back.json"
expect_output "one candidate: singular" '"Handed back 1 architecture candidate to Needs human."' \
  sh -c '"$1" "$2" "[]" "[6]" | jq .summary' _ "$to_apply" "$tmp/back.json"
expect_output "findings and hand-backs together: both counted" \
  '"Posted 1 finding: 1 to Ready, 0 to Needs human. Handed back 1 architecture candidate to Needs human."' \
  sh -c 'jq -s add "$2" "$3" > "$4" && "$1" "$4" "[7]" "[6]" | jq .summary' _ "$to_apply" "$tmp/ready.json" "$tmp/back.json" "$tmp/mixed.json"
expect_output "no candidates given: the findings alone, as before" \
  "$(run "$tmp/both.json" '[7, 9]')" run3 "$tmp/both.json" '[7, 9]' '[]'
expect_output "a hand-back with no candidates: refused" "exit 2 null" run "$tmp/back.json" '[6]'
expect_output "a hand-back of a batched ticket that isn't a candidate: refused" "exit 2 null" run3 "$tmp/back.json" '[6]' '[12]'
jq '.[0].add = "agent:ready"' "$tmp/back.json" > "$tmp/back-ready.json"
expect_output "a candidate moved to Ready: refused" "exit 2 null" run3 "$tmp/back-ready.json" '[]' '[6]'
jq '.[0].remove = "agent:in-progress"' "$tmp/back.json" > "$tmp/back-claimed.json"
expect_output "a candidate moved out of In progress: refused" "exit 2 null" run3 "$tmp/back-claimed.json" '[]' '[6]'
jq '.[0].comment = ""' "$tmp/back.json" > "$tmp/back-empty.json"
expect_output "a hand-back without its comment: refused" "exit 2 null" run3 "$tmp/back-empty.json" '[]' '[6]'
expect_output "a ticket both batched and a candidate: refused" "exit 2 null" run3 "$tmp/back.json" '[6]' '[6]'
expect_output "candidates that aren't a list of numbers: refused" "exit 2 null" run3 "$tmp/back.json" '[]' '6'
finish
