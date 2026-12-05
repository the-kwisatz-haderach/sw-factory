#!/usr/bin/env bash
# Which PRs are the factory's own is one list of branch prefixes, the
# implementer's `agent/issue-` and a spec's `agent/spec-`, held in the names
# registry (names.json) and read through scripts/review/agent-branch.jq by the
# scripts that filter PRs. check-conventions keeps scripts from spelling a
# prefix, and workflows from spelling an unregistered one; the workflow gates
# can't call a script, so this pins each of them to the whole list: a prefix
# registered and missing from a gate would review, or hand back, the wrong PRs.
set -u
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/lib.sh"
review="$here/../review"
workflow="$here/../../.github/workflows/review.yml"
job() { awk -v key="  $1:" '/^  [a-z-]+:$/ { in_job = ($0 == key) } in_job' "$workflow" | tr -s ' \n' '  '; }

prefixes="$("$here/../names" branches)"
expect_output "the registry holds the implementer's and a spec's prefix" "agent/issue- agent/spec-" \
  echo "$(tr '\n' ' ' <<< "$prefixes" | sed 's/ $//')"

# own <head-ref> <head-repo>: whether the module reads the PR as one of o/r's own.
own() { jq -nc -L "$review" --arg ref "$1" --arg head "$2" \
  'include "agent-branch"; {head: {ref: $ref, repo: {full_name: $head}}} | agent_pr("o/r")'; }
expect_output "an agent/issue- branch of the repo is an agent PR" true own agent/issue-12 o/r
expect_output "so is a spec's integration branch" true own agent/spec-40 o/r
expect_output "not another branch" false own feature/x o/r
expect_output "nor a fork's branch of the same name" false own agent/issue-12 x/fork

# Both scripts that filter PRs use the module.
for script in agent-prs handback-ticket; do
  expect_status "$script includes the module" 0 grep -qF 'include "agent-branch";' "$review/$script"
done

# The gates take the registry's prefixes, in its order.
gate="($(while IFS= read -r p; do printf "startsWith(github.event.pull_request.head.ref, '%s') || " "$p"; done <<< "$prefixes" \
  | sed 's/ || $//'))"
for j in review handback; do
  expect_status "review.yml's $j gate takes exactly the registry's prefixes" 0 grep -qF "$gate" <<< "$(job "$j")"
done

finish
