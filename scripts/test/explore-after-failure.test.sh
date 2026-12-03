#!/usr/bin/env bash
set -u
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/lib.sh"
after="$here/../explore/after-failure"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
url="https://github.com/o/r/actions/runs/1"

# One claimed ticket as `gh issue view --json number,state,labels` prints it.
ticket() { # <number> <state> <label>...
  local n="$1" state="$2"; shift 2
  jq -nc --argjson n "$n" --arg state "$state" '{number: $n, state: $state, labels: [$ARGS.positional[] | {name: .}]}' \
    --args "$@"
}
# run <usage-limited>: the exit status and each write as ticket, move.
run() {
  local out; out="$("$after" "$tmp/claimed.json" "$1" "$url" 2> /dev/null)"
  echo "exit $? $(jq -c '.writes // [] | map("#\(.ticket) \(.remove)->\(.add)")' <<< "${out:-null}")"
}

jq -s . <(ticket 7 OPEN bug agent:in-progress) <(ticket 9 OPEN agent:in-progress) > "$tmp/claimed.json"
expect_output "a broken run: each claimed ticket still In progress goes to Failed" \
  'exit 0 ["#7 agent:in-progress->agent:failed","#9 agent:in-progress->agent:failed"]' run false
expect_output "a usage-limited run: each goes back to Exploring, never Failed" \
  'exit 0 ["#7 agent:in-progress->agent:explore","#9 agent:in-progress->agent:explore"]' run true

expect_output "the Failed comment names the retry and links the run" \
  "The explore run broke before it finished (a failed step, a timeout, a cancel, an expired token or a findings file it refused). See the run for what went wrong, then re-add \`agent:explore\` to retry.

Run: $url" sh -c '"$1" "$2" false "$3" | jq -r ".writes[0].comment"' _ "$after" "$tmp/claimed.json" "$url"
expect_output "the re-queue comment says why and links the run" \
  "Usage limit hit; put back in Exploring for the next explore run.

Run: $url" sh -c '"$1" "$2" true "$3" | jq -r ".writes[0].comment"' _ "$after" "$tmp/claimed.json" "$url"

# A ticket that already moved on (its finding posted before the break, or a
# human relabelled or closed it) is left alone, and said so.
jq -s . <(ticket 7 OPEN agent:ready) <(ticket 8 OPEN agent:needs-human) <(ticket 9 OPEN agent:in-progress) \
  <(ticket 10 CLOSED agent:in-progress) > "$tmp/claimed.json"
expect_output "only the tickets still In progress are written" \
  'exit 0 ["#9 agent:in-progress->agent:failed"]' run false
expect_output "and the others are named as left alone" \
  'Ticket #7 is not `agent:in-progress` (agent:ready); left as it is.
Ticket #8 is not `agent:in-progress` (agent:needs-human); left as it is.
Ticket #10 is CLOSED; left as it is.' \
  sh -c '"$1" "$2" false "$3" | jq -r ".left[]"' _ "$after" "$tmp/claimed.json" "$url"
jq -s . <(ticket 7 OPEN agent:in-progressed) > "$tmp/claimed.json"
expect_output "only the exact label counts" 'exit 0 []' run false

echo '[]' > "$tmp/claimed.json"
expect_output "no claimed ticket: nothing to write" 'exit 0 []' run true

# An API error never reads as a ticket that moved on.
echo '[{"message":"Not Found"}]' > "$tmp/claimed.json"
expect_output "a ticket that isn't one fails" 'exit 1 []' run false
echo '{}' > "$tmp/claimed.json"
expect_output "not a list fails" 'exit 1 []' run false
expect_status "a missing file fails" 1 "$after" "$tmp/absent.json" false "$url"
jq -s . <(ticket 7 OPEN agent:in-progress) > "$tmp/claimed.json"
expect_output "a usage flag that's neither true nor false fails" 'exit 1 []' run maybe

# The workflow side: a follow-up job that runs only after a claim, even after
# a timeout or a cancel, and hands this script the claim and the usage check.
workflow="$here/../../.github/workflows/explore.yml"
job() { awk -v key="  $1:" '/^  [a-z-]+:$/ { in_job = ($0 == key) } in_job' "$workflow"; }
follow="$(job report-failure)"
expect_status "report-failure follows the explore job" 0 grep -qx '    needs: explore' <<< "$follow"
expect_status "it runs on a failure or a cancel, only after a claim" 0 \
  grep -qxF "    if: (failure() || cancelled()) && needs.explore.outputs.claimed != ''" <<< "$follow"
expect_status "the claim is an output of the explore job" 0 \
  grep -qxF '      claimed: ${{ steps.claim.outputs.claimed }}' < <(job explore)
expect_status "and so is the usage check" 0 \
  grep -qxF '      usage_limited: ${{ steps.usage.outputs.limited }}' < <(job explore)
expect_status "the claim step records the batch before its first edit" 0 \
  sh -c "awk '/id: claim\$/ { s = 1 } s && /gh issue edit|claimed=/ { print; exit }' | grep -qF 'claimed=\$BATCH'" <<< "$(job explore)"
expect_status "the follow-up decides with after-failure" 0 \
  grep -qF 'scripts/explore/after-failure "$RUNNER_TEMP/claimed.json" "$USAGE_LIMITED" "$RUN_URL"' <<< "$follow"
finish
