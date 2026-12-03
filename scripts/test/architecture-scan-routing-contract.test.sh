#!/usr/bin/env bash
# The stub calls every task on every event, so each task's `if` routes. The
# scan takes its own cron and a dispatch by a human with no inputs; the
# implementer and review's backstop take the other cron, and the implementer
# takes an input-less dispatch only from github-actions[bot] (chaining). A
# drift here would run the scan on every chain or a backstop every other
# night at 03:00, silently. The concurrency groups follow the same split, so a
# skipped job never takes a real run's pending slot. A dispatch with `task:
# explore` is explore's, by a human or by github-actions[bot] (its chaining),
# so neither the scan nor the implementer takes it, in its gate or its group.
# This pins the stub's scan cron literal on every side, the stub's `task`
# input, and the scan job's timeouts and checkout.
set -u
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/lib.sh"
workflows="$here/../../.github/workflows"
stub="$here/../../templates/factory.yml"

job() { awk -v key="  $2:" '/^  [a-z-]+:$/ { in_job = ($0 == key) } in_job' "$workflows/$1"; }
# A block's text with the whitespace collapsed, for clauses spread over lines.
flat() { tr -s ' \n' '  '; }
scan="$(job architecture-scan.yml scan)"
implement="$(job implementer.yml implement)"
backstop="$(job review.yml backstop)"
cron="$(grep -oE "cron: \"0 3 [^\"]+\"" "$stub" | sed 's/cron: //; s/"//g')"

expect_output "the stub's scan cron is every other day at 03:00" "0 3 */2 * *" echo "$cron"
expect_output "the scan's gate and its concurrency group both take that cron" 2 \
  sh -c 'grep -oF "github.event.schedule == '"'$cron'"'" | wc -l | tr -d " "' <<< "$scan"
expect_output "the scan's gate and its group both take a dispatch with no inputs from a human" 2 \
  sh -c 'grep -oF "github.event_name == '"'workflow_dispatch'"' && !github.event.inputs.ticket && !github.event.inputs.pr && github.event.inputs.task != '"'explore'"' && github.triggering_actor != '"'github-actions[bot]'"'" | wc -l | tr -d " "' \
  < <(flat <<< "$scan")
expect_output "the implementer's gate and its group both refuse the scan's cron" 2 \
  sh -c 'grep -oF "github.event.schedule != '"'$cron'"'" | wc -l | tr -d " "' <<< "$implement"
expect_output "the implementer's gate and its group both take an input-less dispatch only from github-actions[bot], and not one for explore" 2 \
  sh -c 'grep -oF "(github.event_name == '"'workflow_dispatch'"' && !github.event.inputs.ticket && !github.event.inputs.pr && github.event.inputs.task != '"'explore'"' && github.triggering_actor == '"'github-actions[bot]'"')" | wc -l | tr -d " "' \
  < <(flat <<< "$implement")
expect_status "the stub template declares the \`task\` input" 0 grep -qE '^      task:$' "$stub"
expect_status "the stub template says what \`task: explore\` is for" 0 grep -qF 'task: explore' "$stub"
expect_status "review's backstop refuses the scan's cron" 0 \
  grep -qF "if: github.event_name == 'schedule' && github.event.schedule != '$cron'" <<< "$backstop"

# The entrypoint's budget is 17 min (src/architecture-scan/main.ts): the agent
# step backs it up, and the job leaves the telemetry its margin.
expect_status "the scan job times out at 20 min" 0 grep -qx '    timeout-minutes: 20' <<< "$scan"
expect_status "the scan step times out at 18 min" 0 \
  sh -c "awk '/^      - name: Scan$/ { s = 1 } s && /timeout-minutes:/ { print; exit }' | grep -qx '        timeout-minutes: 18'" <<< "$scan"
# The agent can read the whole checkout, .git/config included.
checkout="$(awk '/^      - name: Check out the default branch$/ { s = 1; next } s && /^      - name: / { exit } s' <<< "$scan")"
expect_status "the target checkout persists no credentials" 0 grep -qx '          persist-credentials: false' <<< "$checkout"
expect_status "the target checkout has full history, for the hot spots" 0 grep -qx '          fetch-depth: 0' <<< "$checkout"
finish
