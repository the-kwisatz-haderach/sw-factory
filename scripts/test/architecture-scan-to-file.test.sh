#!/usr/bin/env bash
set -u
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/lib.sh"
to_file="$here/../architecture-scan/to-file"

tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
issue() { jq -nc --arg t "$1" --arg b "$2" '{title: $t, body: $b, labels: ["architecture-candidate", "agent:needs-human"]}'; }
jq -s . <(issue "Deepen A" "body a") <(issue "Deepen B" "body b") > "$tmp/two.json"
jq '.[:1]' "$tmp/two.json" > "$tmp/one.json"
echo '[]' > "$tmp/none.json"

# run <planned file>: the exit status and the decision, compact.
run() { local out; out="$("$to_file" "$1" 2> /dev/null)"; echo "exit $? $(jq -c . <<< "${out:-null}")"; }

expect_output "two planned: both to file, in order, as planned, and the count" \
'exit 0 {"issues":[{"title":"Deepen A","body":"body a","labels":["architecture-candidate","agent:needs-human"]},{"title":"Deepen B","body":"body b","labels":["architecture-candidate","agent:needs-human"]}],"summary":"Filed 2 architecture candidates."}' \
  run "$tmp/two.json"
expect_output "one planned: singular" '"Filed 1 architecture candidate."' \
  sh -c '"$1" "$2" | jq .summary' _ "$to_file" "$tmp/one.json"
expect_output "nothing planned: nothing to file, and says so" \
  'exit 0 {"issues":[],"summary":"No architecture candidate worth filing: 0 issues filed."}' run "$tmp/none.json"

# Anything but the plan the entrypoint writes is refused before filing.
jq '.[1].labels += ["agent:ready"]' "$tmp/two.json" > "$tmp/ready.json"
expect_output "a planned issue with other labels: refused" "exit 2 null" run "$tmp/ready.json"
echo '{"title": "x"}' > "$tmp/object.json"
expect_output "not a list: refused" "exit 2 null" run "$tmp/object.json"
expect_output "no planned-issues file: refused" "exit 2 null" run "$tmp/absent.json"
jq '.[0].title = ""' "$tmp/two.json" > "$tmp/untitled.json"
expect_output "an empty title: refused" "exit 2 null" run "$tmp/untitled.json"
finish
