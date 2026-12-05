#!/usr/bin/env bash
set -u
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/lib.sh"
root="$here/../.."

# The labels opt-in creates are the registry's, agent:explore and agent:spec
# among them, and the board sweep shows each as a Status of its own.
created="$(jq -n '{mode: "apply", allow_public: false,
  repo: {private: true, actions_enabled: true, actions_allowed: "all", has_checks: true, topic: true},
  files: {stub: "current", triage: "absent"}, pr: null, labels: [],
  secrets: ["CLAUDE_CODE_OAUTH_TOKEN"], variables: [], env: [], app: "installed"}' \
  | "$root/scripts/opt-in-plan" | jq -r 'select(.action == "label") | .name' | sort)"
registered="$("$root/scripts/names" labels | sort)"
expect_output "opt-in creates every registered label" "$registered" echo "$created"
untracked="$(jq -Rn '{issues: [inputs | {id: ., labels: [.]}], items: []}' <<< "$registered" \
  | "$root/scripts/board/plan" | jq -r '.[] | select(.status == "Triage") | .content')"
expect_output "the board shows every registered label as a Status, not Triage" "" echo "$untracked"
expect_status "opt-in creates agent:explore" 0 grep -qx 'agent:explore' <<< "$created"
expect_status "opt-in creates agent:spec" 0 grep -qx 'agent:spec' <<< "$created"

# The triage mapping is §5's: role → label.
row() { grep -E "^\| \`$1\`" "$root/templates/triage-labels.md" | cut -d'|' -f3 | sed 's/^ *//; s/ *$//'; }
expect_output "needs-triage maps to no agent: label" "_(no \`agent:\` label)_" row needs-triage
expect_output "needs-info maps to agent:needs-human" "\`agent:needs-human\`" row needs-info
expect_output "ready-for-agent maps to agent:ready" "\`agent:ready\`" row ready-for-agent
expect_output "ready-for-human maps to agent:needs-human" "\`agent:needs-human\`" row ready-for-human
expect_output "wontfix closes as not planned" "_(close the issue as \"not planned\"; no label)_" row wontfix

# The stub opt-in installs: the architecture scan is a job of its own, on its
# own schedule, which deleting the job opts out of (docs/opt-in.md).
stub="$root/templates/factory.yml"
stub_job() { awk -v key="  $1:" '/^  [a-z-]+:$/ { in_job = ($0 == key) } in_job' "$stub"; }
scan="$(stub_job architecture-scan)"
expect_output "the stub's architecture-scan job calls the scan workflow" \
  "    uses: the-kwisatz-haderach/sw-factory/.github/workflows/architecture-scan.yml@main" \
  grep -E '^    uses:' <<< "$scan"
expect_output "the scan job may read the code and write issues, nothing else" "contents: read
issues: write" \
  sh -c "awk '/^    permissions:$/ { p = 1; next } p && /^    [a-z]/ { p = 0 } p' | sed 's/^ *//'" <<< "$scan"
expect_output "the scan job forwards the token and the optional Langfuse keys" \
  "CLAUDE_CODE_OAUTH_TOKEN LANGFUSE_PUBLIC_KEY LANGFUSE_SECRET_KEY" \
  sh -c "awk '/^    secrets:$/ { s = 1; next } s && /^      [A-Z_]+:/ { sub(/:.*/, \"\"); sub(/^ */, \"\"); print }' | paste -sd' ' -" <<< "$scan"
expect_output "the stub's schedules: the daily backstop, and the scan every other day" '"0 2 * * *"
"0 3 */2 * *"' \
  sh -c "awk '/^  schedule:$/ { s = 1; next } s && /^ *#/ { next } s && /^    - cron:/ { sub(/^    - cron: */, \"\"); print; next } s { exit }' '$stub'"
expect_status "the stub still lets a manual dispatch through (it starts a scan)" 0 \
  grep -qE '^  workflow_dispatch:$' "$stub"

# Explore is a job of its own too, which deleting opts out of; it has no
# schedule of its own (the daily backstop starts it).
explore="$(stub_job explore)"
expect_output "the stub's explore job calls the explore workflow" \
  "    uses: the-kwisatz-haderach/sw-factory/.github/workflows/explore.yml@main" \
  grep -E '^    uses:' <<< "$explore"
expect_output "the explore job may read the code, write issues and dispatch its chain, nothing else" "contents: read
issues: write
actions: write" \
  sh -c "awk '/^    permissions:$/ { p = 1; next } p && /^    [a-z]/ { p = 0 } p' | sed 's/^ *//'" <<< "$explore"
expect_output "the stub says how to opt out of explore" \
  "# To opt out of explore, delete the \`explore\` job." \
  grep -F '# To opt out of explore' "$stub"
finish
