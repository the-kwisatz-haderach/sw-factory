#!/usr/bin/env bash
# The stub calls every task on every event, so each task's `if` routes.
# Explore takes three events: an allowlisted human adds `agent:explore` to an
# issue; the 02:00 backstop cron; and a stub dispatch with `task: explore` by
# github-actions[bot], its own chaining. Another label, a bot's label, someone
# off the allowlist, a PR, the scan's cron or anyone else's dispatch must
# start nothing, or anyone could spend the subscription's usage. Neither the
# label nor the dispatch may start the implementer, review or the scan; the
# 02:00 cron is the implementer's and review's backstop too, by design, but
# never the scan's. The concurrency group follows the same split, so a
# skipped job never takes a real run's pending slot. This pins those clauses,
# the chaining step, the job's timeouts and checkout, its stub job, and that
# it stays out of the implementer's daily cap.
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
explore="$(job "$workflows/explore.yml" explore)"
gate="$(awk '/^    if: >-$/ { s = 1; next } s && /^    [a-z-]+:/ { exit } s' <<< "$explore" | flat)"
implement="$(job "$workflows/implementer.yml" implement)"

# The group checks the allowlist and refuses a bot too, so a label nobody may
# act on can't take the factory-explore slot from a run waiting in it.
expect_output "explore's gate and its concurrency group both take an agent:explore label on an issue, by an allowlisted human only" 2 \
  count "github.event_name == 'issues' && github.event.label.name == 'agent:explore' && !github.event.issue.pull_request && contains(format(',{0},', inputs.allowlist), format(',{0},', github.triggering_actor)) && !endsWith(github.triggering_actor, '[bot]')" \
  < <(flat <<< "$explore" | sed "s/ && github.event.action == 'labeled'//")
expect_status "explore's gate takes only a labeled event" 0 grep -qF "github.event.action == 'labeled'" <<< "$gate"
expect_output "explore's gate and its group both take the 02:00 backstop cron" 2 \
  count "(github.event_name == 'schedule' && github.event.schedule == '0 2 * * *')" < <(flat <<< "$explore")
expect_status "the stub's backstop cron is 02:00 daily" 0 grep -qx '    - cron: "0 2 \* \* \*"' "$stub"
expect_output "explore's gate and its group both take a \`task: explore\` dispatch by github-actions[bot] only" 2 \
  count "(github.event_name == 'workflow_dispatch' && github.event.inputs.task == 'explore' && github.triggering_actor == 'github-actions[bot]')" \
  < <(flat <<< "$explore")
expect_output "explore's gate has those three triggers and no other: no PR, no other cron, no other dispatch" \
  "issues schedule workflow_dispatch" \
  sh -c "grep -oE \"github.event_name == '[a-z_]+'\" | sed \"s/.*== '//; s/'\$//\" | paste -sd' ' -" <<< "$gate"
expect_output "explore's gate names one label" "agent:explore" \
  sh -c "grep -oE \"label.name == '[^']+'\" | sed \"s/.*== '//; s/'\$//\"" <<< "$gate"
expect_output "explore's gate names one cron" "0 2 * * *" \
  sh -c "grep -oE \"schedule == '[^']+'\" | sed \"s/.*== '//; s/'\$//\"" <<< "$gate"
expect_output "only the implementer takes agent:ready; it never takes agent:explore" 0 \
  count "agent:explore" <<< "$implement"
for wf in review.yml architecture-scan.yml; do
  expect_output "$wf takes no issue event" 0 count "github.event_name == 'issues'" < "$workflows/$wf"
done
# A \`task: explore\` dispatch carries no ticket and no PR.
expect_output "the implementer's gate and its group both refuse a \`task: explore\` dispatch" 2 \
  count "github.event.inputs.task != 'explore'" <<< "$implement"
expect_output "the scan's gate and its group both refuse a \`task: explore\` dispatch" 2 \
  count "github.event.inputs.task != 'explore'" <<< "$(job "$workflows/architecture-scan.yml" scan)"
expect_status "review takes a dispatch only with a PR" 0 \
  grep -qF "(github.event_name == 'workflow_dispatch' && github.event.inputs.pr && !github.event.inputs.ticket" \
  < <(job "$workflows/review.yml" review | flat)
expect_status "review takes no other dispatch" 1 \
  grep -qE "github.event_name == 'workflow_dispatch'( \|\||\))" < <(cat "$workflows/review.yml" | flat)
expect_status "the scan never takes the 02:00 cron" 1 grep -qF "schedule == '0 2 * * *'" "$workflows/architecture-scan.yml"

# Chaining (§10): after a clean run, while Exploring tickets remain, the run
# dispatches the stub with \`task: explore\`. GITHUB_TOKEN's dispatch is by
# github-actions[bot], which is what the gate takes.
chain="$(awk '/^      - name: Chain to the next explore run$/ { s = 1; next } s && /^      - name: / { exit } s' <<< "$explore")"
expect_status "explore has a chaining step" 0 test -n "$chain"
expect_status "the chain dispatches the stub with \`task: explore\`" 0 \
  grep -qF -- '/dispatches" -f ref="$DEFAULT_BRANCH" -f "inputs[task]=explore"' <<< "$chain"
expect_status "should-chain decides it" 0 grep -qF '"$FACTORY/scripts/explore/should-chain"' <<< "$chain"
expect_output "the chain step runs only when every step before it succeeded" "        if: env.BATCH != ''" \
  grep -E '^        if:' <<< "$chain"
expect_status "a failed chain doesn't fail the run" 0 grep -qx '        continue-on-error: true' <<< "$chain"
expect_output "the chain comes right after posting the findings" "Post the findings" \
  sh -c "grep -E '^      - name: ' | sed 's/^      - name: //' | grep -B1 -x 'Chain to the next explore run' | head -1" <<< "$explore"
expect_status "explore may dispatch the stub" 0 \
  sh -c "awk '/^    permissions:\$/ { p = 1; next } p && /^    [a-z]/ { p = 0 } p' | grep -qx '      actions: write'" <<< "$explore"
expect_status "a run waits for the one before; none is cancelled" 0 \
  grep -qx '      cancel-in-progress: false' <<< "$explore"
expect_status "the group is factory-explore" 0 grep -qF "&& 'factory-explore' ||" <<< "$explore"

# The allowlist is the implementer's humans: one set of owners starts runs.
# Its bots are left out, since the gate refuses a bot's label anyway.
default() { awk '/^      allowlist:$/ { in_input = 1 } in_input && /^        default:/ { print; exit }' "$workflows/$1"; }
logins() { tr -d '"' <<< "${1#*default: }"; }
humans() { logins "$1" | tr ',' '\n' | grep -v '\[bot\]$' | paste -sd, -; }
expect_output "explore defaults to the implementer's allowlist without its bots" "$(humans "$(default implementer.yml)")" \
  logins "$(default explore.yml)"
expect_status "the implementer's allowlist has a human on it" 0 test -n "$(humans "$(default implementer.yml)")"

# The entrypoint's budget is 17 min (src/explore/main.ts): the agent step
# backs it up, and the job leaves the telemetry its margin.
expect_status "the explore job times out at 20 min" 0 grep -qx '    timeout-minutes: 20' <<< "$explore"
expect_status "the explore step times out at 18 min" 0 \
  sh -c "awk '/^      - name: Explore$/ { s = 1 } s && /timeout-minutes:/ { print; exit }' | grep -qx '        timeout-minutes: 18'" <<< "$explore"
checkout="$(awk '/^      - name: Check out the default branch$/ { s = 1; next } s && /^      - name: / { exit } s' <<< "$explore")"
expect_status "the target checkout persists no credentials" 0 grep -qx '          persist-credentials: false' <<< "$checkout"

# runs-today counts the implementer's runs by its job id and its claim step.
expect_status "explore's job isn't named like the implementer's" 1 grep -qE '^  implement:$|^    name:' <<< "$explore"
expect_status "explore's claim isn't named like the implementer's" 1 grep -qx '      - name: Claim the ticket' <<< "$explore"

# The stub forwards the label event to an explore job of its own.
stub_explore="$(job "$stub" explore)"
expect_output "the stub's explore job calls the explore workflow" \
  "    uses: the-kwisatz-haderach/sw-factory/.github/workflows/explore.yml@main" grep -E '^    uses:' <<< "$stub_explore"
expect_output "the stub's explore job may read the code, write issues and dispatch its chain, nothing else" "contents: read
issues: write
actions: write" \
  sh -c "awk '/^    permissions:$/ { p = 1; next } p && /^    [a-z]/ { p = 0 } p' | sed 's/^ *//'" <<< "$stub_explore"
expect_output "the stub's explore job forwards the token and the optional Langfuse keys" \
  "CLAUDE_CODE_OAUTH_TOKEN LANGFUSE_PUBLIC_KEY LANGFUSE_SECRET_KEY" \
  sh -c "awk '/^    secrets:$/ { s = 1; next } s && /^      [A-Z_]+:/ { sub(/:.*/, \"\"); sub(/^ */, \"\"); print }' | paste -sd' ' -" <<< "$stub_explore"
expect_status "the stub forwards issue labels" 0 \
  grep -qx '    types: \[labeled\]' <<< "$(awk '/^  issues:$/ { getline; print }' "$stub")"
finish
