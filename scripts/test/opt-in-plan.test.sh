#!/usr/bin/env bash
set -u
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/lib.sh"
plan="$here/../opt-in-plan"

# A repo that's fully opted in: every later case changes one thing about it.
opted_in='{
  "mode": "apply", "allow_public": false,
  "repo": {"private": true, "actions_enabled": true, "actions_allowed": "all",
           "has_checks": true, "topic": true},
  "files": {"stub": "current", "triage": "absent"},
  "pr": null,
  "labels": [
    {"name": "agent:ready", "color": "0e8a16", "description": "Queued for the implementer"},
    {"name": "agent:in-progress", "color": "fbca04", "description": "An implementer run has claimed this ticket"},
    {"name": "agent:in-review", "color": "1d76db", "description": "PR open; waiting on automated review or the owner"},
    {"name": "agent:needs-human", "color": "d93f0b", "description": "Handed back: change the ticket, then re-add agent:ready"},
    {"name": "agent:failed", "color": "b60205", "description": "The run broke; re-add agent:ready to retry"},
    {"name": "agent:explore", "color": "5319e7", "description": "Queued for explore: does it have merit, and is it an easy call?"},
    {"name": "agent:spec", "color": "006b75", "description": "A spec being built whole: decomposed, built on its integration branch, one PR"}
  ],
  "secrets": ["CLAUDE_CODE_OAUTH_TOKEN"], "variables": [], "env": [],
  "app": "installed"
}'

# decide <jq update to the opted-in state>: prints every decision that isn't
# an `ok` or a `note`, one per line, as "kind [action] [name]".
decide() {
  jq -c "$1" <<<"$opted_in" | "$plan" \
    | jq -r 'select(.kind != "ok" and .kind != "note")
      | [.kind, .action, .name] | map(select(. != null)) | join(" ")'
}
# files_of <jq update>: prints the files the open-pr decision carries.
files_of() { jq -c "$1" <<<"$opted_in" | "$plan" | jq -c 'select(.action == "open-pr") | .files'; }
# label_of <jq update> <name>: prints the label decision for that label.
label_of() { jq -c "$1" <<<"$opted_in" | "$plan" | jq -c --arg n "$2" 'select(.name == $n) | {name, color, description}'; }
# reason <jq update> <kind>: prints the reasons of that kind of decision.
reason() { jq -c "$1" <<<"$opted_in" | "$plan" | jq -r --arg k "$2" 'select(.kind == $k) | .reason'; }

expect_output "an opted-in repo needs nothing" "" decide '.'

expect_output "no ## Checks: refuses, and nothing else happens" "stop" \
  decide '.repo.has_checks = false | .files.stub = "absent" | .repo.topic = false'
expect_output "a public repo is refused" "stop" decide '.repo.private = false'
expect_output "a public repo with --allow-public is fine" "" decide '.repo.private = false | .allow_public = true'
expect_output "Actions disabled: refuses" "stop" decide '.repo.actions_enabled = false'
expect_output "Actions limited to the repo's own: refuses, since the stub calls the factory's workflows" "stop" \
  decide '.repo.actions_allowed = "local_only"'
expect_output "Actions limited to selected ones passes" "" decide '.repo.actions_allowed = "selected"'

# Step 3: the opt-in PR.
expect_output "no stub on the default branch: opens the PR with the stub, then waits for it and the topic" "do open-pr
wait
wait" decide '.files.stub = "absent" | .repo.topic = false'
expect_output "the PR carries the stub only when there's no triage mapping" '["stub"]' \
  files_of '.files.stub = "absent"'
expect_output "the PR carries the triage mapping when the repo has one" '["stub","triage"]' \
  files_of '.files.stub = "absent" | .files.triage = "outdated"'
expect_output "an outdated stub gets a PR, and the topic stays" "do open-pr
wait" decide '.files.stub = "outdated"'
expect_output "a triage mapping that isn't the factory's gets a PR" "do open-pr
wait" decide '.files.triage = "outdated"'
expect_output "a current triage mapping needs nothing" "" decide '.files.triage = "current"'
# Deleting the stub's architecture-scan job opts out of the scan alone
# (docs/opt-in.md): opt-in must not offer to put it back.
expect_output "a stub without the scan job needs nothing" "" decide '.files.stub = "current-without-scan"'
expect_output "check: a stub without the scan job passes" "" decide '.mode = "check" | .files.stub = "current-without-scan"'
expect_output "a stub without the scan job is reported as such" \
  "The stub is current on the default branch, without the architecture scan." \
  sh -c "jq -c '.files.stub = \"current-without-scan\"' | '$plan' | jq -r 'select(.reason | startswith(\"The stub\")) | .reason'" <<<"$opted_in"
expect_output "a stub without the scan job and an outdated triage mapping: the PR carries the mapping only" '["triage"]' \
  files_of '.files.stub = "current-without-scan" | .files.triage = "outdated"'
# Deleting the explore job opts out of explore the same way, alone or with
# the scan.
expect_output "a stub without the explore job needs nothing" "" decide '.files.stub = "current-without-explore"'
expect_output "a stub without the explore job is reported as such" \
  "The stub is current on the default branch, without explore." \
  sh -c "jq -c '.files.stub = \"current-without-explore\"' | '$plan' | jq -r 'select(.reason | startswith(\"The stub\")) | .reason'" <<<"$opted_in"
expect_output "a stub without both jobs is reported as such" \
  "The stub is current on the default branch, without explore and the architecture scan." \
  sh -c "jq -c '.files.stub = \"current-without-explore-and-scan\"' | '$plan' | jq -r 'select(.reason | startswith(\"The stub\")) | .reason'" <<<"$opted_in"
expect_output "a stub without both jobs and an outdated triage mapping: the PR carries the mapping only" '["triage"]' \
  files_of '.files.stub = "current-without-explore-and-scan" | .files.triage = "outdated"'
expect_output "an open PR with the current files: waits for its merge" "wait
wait" decide '.files.stub = "absent" | .repo.topic = false | .pr = {"number": 7, "current": true}'
expect_output "the wait names the PR" "Merge PR #7 (\"Opt in to the factory\"), then run again." \
  reason '.files.stub = "absent" | .pr = {"number": 7, "current": true}' wait
expect_output "an open PR with stale files is brought up to date" "do open-pr
wait" \
  decide '.files.stub = "outdated" | .pr = {"number": 7, "current": false}'

# Step 4: the seven agent: labels, with the factory's colours and descriptions.
expect_output "no labels: creates all seven" "do label agent:ready
do label agent:in-progress
do label agent:in-review
do label agent:needs-human
do label agent:failed
do label agent:explore
do label agent:spec" decide '.labels = []'
expect_output "a repo opted in before explore gets agent:explore" "do label agent:explore" decide '.labels |= .[:5] + .[6:]'
expect_output "a repo opted in before specs gets agent:spec" "do label agent:spec" decide '.labels |= .[:6]'
expect_output "agent:spec is created with the factory's colour and description" \
  '{"name":"agent:spec","color":"006b75","description":"A spec being built whole: decomposed, built on its integration branch, one PR"}' \
  label_of '.labels = []' agent:spec
expect_output "a label is created with the factory's colour and description" \
  '{"name":"agent:failed","color":"b60205","description":"The run broke; re-add agent:ready to retry"}' \
  label_of '.labels = []' agent:failed
expect_output "a label with another colour is recreated" "do label agent:in-review" \
  decide '.labels[2].color = "ffffff"'
expect_output "a label with another description is recreated" "do label agent:ready" \
  decide '.labels[0].description = "go"'
expect_output "label colours compare case-insensitively" "" decide '.labels[0].color = "0E8A16"'
expect_output "other labels are left alone" "" decide '.labels += [{"name": "bug", "color": "d73a4a", "description": ""}]'

# Step 5: the secrets, from the owner's environment.
expect_output "the token in the environment is set, even over an existing secret" "do set-secret CLAUDE_CODE_OAUTH_TOKEN" \
  decide '.env = ["CLAUDE_CODE_OAUTH_TOKEN"]'
expect_output "no token as a secret or in the environment: stops before the App and topic" "stop" \
  decide '.secrets = [] | .repo.topic = false'
expect_output "the stop says what to export" "CLAUDE_CODE_OAUTH_TOKEN is not set on the repo. Export it (the shared token from \`claude setup-token\`), then run again." \
  reason '.secrets = []' stop
expect_output "the Langfuse keys in the environment are set" "do set-secret LANGFUSE_PUBLIC_KEY
do set-secret LANGFUSE_SECRET_KEY" decide '.env = ["LANGFUSE_PUBLIC_KEY", "LANGFUSE_SECRET_KEY"]'
expect_output "an ANTHROPIC_API_KEY secret fails, before any secret is set" "stop" \
  decide '.secrets += ["ANTHROPIC_API_KEY"] | .env = ["CLAUDE_CODE_OAUTH_TOKEN"]'
expect_output "an ANTHROPIC_API_KEY variable fails too" "stop" decide '.variables = ["ANTHROPIC_API_KEY"]'
expect_output "the stop tells the owner to delete it" "ANTHROPIC_API_KEY exists on the repo as a secret or variable. It outranks the Claude token and would switch runs to API billing. Delete it, then run again." \
  reason '.variables = ["ANTHROPIC_API_KEY"]' stop

# Step 6: the Claude App, the only manual step.
expect_output "no App on the repo: stops before the topic" "stop" decide '.app = "missing" | .repo.topic = false'
expect_output "the stop gives the install URL" \
  "The official Claude GitHub App isn't installed on the repo. Add the repo to it at https://github.com/apps/claude/installations/new, then run again." \
  reason '.app = "missing"' stop
expect_output "an App install that couldn't be confirmed stops too" "stop" decide '.app = "unknown"'
expect_output "the App check comes after the PR, labels and secrets" "do open-pr
wait
do label agent:ready
do set-secret CLAUDE_CODE_OAUTH_TOKEN
stop" decide '.app = "missing" | .files.stub = "absent" | .labels = .labels[1:] | .env = ["CLAUDE_CODE_OAUTH_TOKEN"]'

# --check: changes nothing, and reports everything that isn't done.
expect_output "check: an opted-in repo passes" "" decide '.mode = "check"'
expect_output "check: what apply would do or wait for is missing" "missing
missing" decide '.mode = "check" | .files.stub = "absent" | .repo.topic = false'
expect_output "check: a refusal doesn't hide the rest" "missing
missing" decide '.mode = "check" | .repo.has_checks = false | .labels = .labels[1:]'
expect_output "check: the token in the environment doesn't count as set" "missing" \
  decide '.mode = "check" | .secrets = [] | .env = ["CLAUDE_CODE_OAUTH_TOKEN"]'
expect_output "check: names what's missing" "The agent:ready label is missing or differs from the factory's." \
  reason '.mode = "check" | .labels = .labels[1:]' missing
expect_output "check: an App that can't be confirmed is a note, not a failure" "" decide '.mode = "check" | .app = "unknown"'
expect_output "check: a missing App fails" "missing" decide '.mode = "check" | .app = "missing"'

# --opt-out: `pr` is then the open opt-out PR.
expect_output "opt-out: removes the topic and opens the stub-deleting PR; the secrets wait for its merge" "do remove-topic
do open-opt-out-pr
wait" decide '.mode = "opt-out"'
expect_output "opt-out: with the stub gone, deletes the factory's secrets and nothing else" "do delete-secret CLAUDE_CODE_OAUTH_TOKEN
do delete-secret LANGFUSE_SECRET_KEY" \
  decide '.mode = "opt-out" | .repo.topic = false | .files.stub = "absent" | .secrets = ["CLAUDE_CODE_OAUTH_TOKEN", "LANGFUSE_SECRET_KEY", "OTHER"]'
expect_output "opt-out: an open opt-out PR is waited for" "wait" \
  decide '.mode = "opt-out" | .repo.topic = false | .pr = {"number": 9, "current": true}'
expect_output "opt-out: the wait names the PR and the secrets" "Merge PR #9 (\"Opt out of the factory\") to remove the stub, then run again to delete the secrets." \
  reason '.mode = "opt-out" | .pr = {"number": 9, "current": true}' wait
expect_output "opt-out: a repo the opt-in would refuse still opts out" "do remove-topic
do open-opt-out-pr
wait" decide '.mode = "opt-out" | .repo.has_checks = false | .repo.private = false'
expect_output "opt-out: says it left the labels and the App alone" \
  "The agent: labels and the Claude GitHub App installation are left alone. Remove them by hand if you want them gone." \
  reason '.mode = "opt-out" | .repo.topic = false | .files.stub = "absent" | .secrets = []' note

# --rotate: only the secrets, for scripts/rotate-credentials (§4 Rotation).
expect_output "rotate: sets the token from the environment, and touches nothing else" "do set-secret CLAUDE_CODE_OAUTH_TOKEN" \
  decide '.mode = "rotate" | .env = ["CLAUDE_CODE_OAUTH_TOKEN"] | .files.stub = "outdated" | .labels = [] | .repo.topic = false | .app = "unknown" | .repo.has_checks = false'
expect_output "rotate: no token in the environment stops, though the repo has the old one" "stop" \
  decide '.mode = "rotate"'
expect_output "rotate: the stop asks for the new token" "CLAUDE_CODE_OAUTH_TOKEN is not in the environment. Export the new token from \`claude setup-token\`, then run again." \
  reason '.mode = "rotate"' stop
expect_output "rotate: the Langfuse keys in the environment are set too" "do set-secret CLAUDE_CODE_OAUTH_TOKEN
do set-secret LANGFUSE_PUBLIC_KEY
do set-secret LANGFUSE_SECRET_KEY" \
  decide '.mode = "rotate" | .env = ["CLAUDE_CODE_OAUTH_TOKEN", "LANGFUSE_PUBLIC_KEY", "LANGFUSE_SECRET_KEY"]'
expect_output "rotate: an ANTHROPIC_API_KEY still stops it" "stop" \
  decide '.mode = "rotate" | .env = ["CLAUDE_CODE_OAUTH_TOKEN"] | .variables = ["ANTHROPIC_API_KEY"]'
finish
