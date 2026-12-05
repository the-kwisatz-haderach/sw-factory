#!/usr/bin/env bash
set -u
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/lib.sh"
after="$here/../decompose/after-failure"
url="https://github.com/o/r/actions/runs/1"

# run <job-result> <usage-limited> <session-started>: the spec's move.
run() { "$after" "$1" "$2" "$3" "$url" | jq -r '"\(.remove) -> \(.add)"'; }

expect_output "a broken run sends the spec to Failed" \
  "agent:spec,agent:in-progress -> agent:failed" run failure false true
expect_output "a run cancelled during its session sends it to Failed too" \
  "agent:spec,agent:in-progress -> agent:failed" run cancelled false true
expect_output "a usage-limited run puts it back in Building" \
  "agent:in-progress -> agent:spec" run failure true true
expect_output "a decompose job cancelled before its session puts it back in Building" \
  "agent:in-progress -> agent:spec" run cancelled false ""
expect_output "a job that failed before its session still goes to Failed" \
  "agent:spec,agent:in-progress -> agent:failed" run failure false ""

expect_output "the re-queue comment after a cancel says why, and links the run" \
  "The decompose job was cancelled before its session ran, most likely replaced while it waited for the implementer's concurrency group; nothing was filed. Put back in Building for the next run.

Run: $url" sh -c '"$1" cancelled false "" "$2" | jq -r .comment' _ "$after" "$url"
expect_output "the re-queue comment after the usage limit" \
  "Usage limit hit, re-queued for the next backstop.

Run: $url" sh -c '"$1" failure true true "$2" | jq -r .comment' _ "$after" "$url"
expect_output "the Failed comment names the retry and links the run" \
  "The decompose run broke before it finished (a failed step, a timeout, a cancel, or a tickets file it refused). See the run for what went wrong, then re-add \`agent:spec\` to retry. Any sub-tickets it filed before it broke stay: the retry builds them instead of slicing the spec again.

Run: $url" sh -c '"$1" failure false true "$2" | jq -r .comment' _ "$after" "$url"
expect_status "an unknown usage-limited value is refused" 1 "$after" failure maybe true "$url"

finish
