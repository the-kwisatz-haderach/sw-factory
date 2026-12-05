#!/usr/bin/env bash
# Which PRs are the factory's own is one list of branch prefixes, the
# implementer's `agent/issue-` and a spec's `agent/spec-`, defined once in
# scripts/review/agent-branch.jq for the scripts that filter PRs. The
# workflow gates can't call a script, and ticket-of reads the ticket's number
# off the branch in bash, so this pins each of them to that list: a prefix
# added in one place and not the others would review, or hand back, the
# wrong PRs.
set -u
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/lib.sh"
review="$here/../review"
workflow="$here/../../.github/workflows/review.yml"
job() { awk -v key="  $1:" '/^  [a-z-]+:$/ { in_job = ($0 == key) } in_job' "$workflow" | tr -s ' \n' '  '; }

prefixes="$(grep -o 'startswith("[^"]*")' "$review/agent-branch.jq" | sed 's/startswith("\(.*\)")/\1/')"
expect_output "the jq module lists the implementer's and a spec's prefix" "agent/issue- agent/spec-" \
  echo "$(tr '\n' ' ' <<< "$prefixes" | sed 's/ $//')"

# own <head-ref> <head-repo>: whether the module reads the PR as one of o/r's own.
own() { jq -nc -L "$review" --arg ref "$1" --arg head "$2" \
  'include "agent-branch"; {head: {ref: $ref, repo: {full_name: $head}}} | agent_pr("o/r")'; }
expect_output "an agent/issue- branch of the repo is an agent PR" true own agent/issue-12 o/r
expect_output "so is a spec's integration branch" true own agent/spec-40 o/r
expect_output "not another branch" false own feature/x o/r
expect_output "nor a fork's branch of the same name" false own agent/issue-12 x/fork

# Both scripts that filter PRs use the module, and spell no prefix of their own.
for script in agent-prs handback-ticket; do
  expect_status "$script includes the module" 0 grep -qF 'include "agent-branch";' "$review/$script"
  expect_status "$script names no prefix itself" 1 grep -qF 'startswith("agent/' "$review/$script"
done

# The gates take the same prefixes, in the same order.
gate="($(while IFS= read -r p; do printf "startsWith(github.event.pull_request.head.ref, '%s') || " "$p"; done <<< "$prefixes" \
  | sed 's/ || $//'))"
for j in review handback; do
  expect_status "review.yml's $j gate takes exactly the module's prefixes" 0 grep -qF "$gate" <<< "$(job "$j")"
done
# ticket-of reads the number off each prefix's branch.
while IFS= read -r p; do
  expect_status "ticket-of reads the number off an $p branch" 0 grep -qF "  $p*) echo \"\${branch#$p}\" ;;" "$review/ticket-of"
done <<< "$prefixes"

finish
