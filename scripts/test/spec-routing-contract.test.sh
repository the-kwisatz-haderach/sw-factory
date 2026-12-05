#!/usr/bin/env bash
# The stub calls every task on every event, so each task's `if` routes.
# Adding `agent:spec` to a spec (the Building state, §7) starts the
# implementer, under the same checks as `agent:ready`: an allowlisted human,
# not a bot, on an issue, not a PR. It starts no other task. The concurrency
# group takes the same label, so a skipped job never takes a real run's
# pending slot. The stub already forwards every issue label.
set -u
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/lib.sh"
workflows="$here/../../.github/workflows"
stub="$here/../../templates/factory.yml"

job() { awk -v key="  $2:" '/^  [a-z-]+:$/ { in_job = ($0 == key) } in_job' "$1"; }
# A block's text with the whitespace collapsed, for clauses spread over lines.
flat() { tr -s ' \n' '  '; }
# count <fixed string>: how often stdin holds it.
count() { grep -oF "$1" | wc -l | tr -d ' '; }
implement="$(job "$workflows/implementer.yml" implement | flat)"
labels="(github.event.label.name == 'agent:ready' || github.event.label.name == 'agent:spec')"

expect_status "the implementer's gate takes agent:spec as it takes agent:ready: on an issue, by an allowlisted human only" 0 \
  grep -qF "(github.event_name == 'issues' && github.event.action == 'labeled' && $labels && !github.event.issue.pull_request && contains(format(',{0},', inputs.allowlist), format(',{0},', github.triggering_actor)) && !endsWith(github.triggering_actor, '[bot]'))" \
  <<< "$implement"
expect_status "the implementer's concurrency group takes agent:spec as it takes agent:ready" 0 \
  grep -qF "((github.event_name == 'issues' && $labels && !github.event.issue.pull_request)" <<< "$implement"
expect_output "agent:spec appears only in the gate and the group" 2 count "label.name == 'agent:spec'" <<< "$implement"
for wf in explore.yml review.yml architecture-scan.yml board-sweep.yml; do
  expect_output "$wf never takes agent:spec" 0 count "label.name == 'agent:spec'" < "$workflows/$wf"
done
# A finished spec's PR comes from its integration branch: review reviews it,
# and hands the spec back if it closes unmerged, as for a ticket's PR.
heads="(startsWith(github.event.pull_request.head.ref, 'agent/issue-') || startsWith(github.event.pull_request.head.ref, 'agent/spec-'))"
for j in review handback; do
  expect_status "review.yml's $j job takes a spec's PR as it takes a ticket's" 0 \
    grep -qF "&& $heads && github.event.pull_request.head.repo.full_name == github.repository" \
    <<< "$(job "$workflows/review.yml" "$j" | flat)"
done
expect_status "the stub forwards issue labels" 0 \
  grep -qx '    types: \[labeled\]' <<< "$(awk '/^  issues:$/ { getline; print }' "$stub")"
finish
