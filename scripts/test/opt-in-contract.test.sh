#!/usr/bin/env bash
set -u
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/lib.sh"
root="$here/../.."

# The labels opt-in creates are the five the board sweep maps to a Status.
created="$(jq -n '{mode: "apply", allow_public: false,
  repo: {private: true, actions_enabled: true, actions_allowed: "all", has_checks: true, topic: true},
  files: {stub: "current", triage: "absent"}, pr: null, labels: [],
  secrets: ["CLAUDE_CODE_OAUTH_TOKEN"], variables: [], env: [], app: "installed"}' \
  | "$root/scripts/opt-in-plan" | jq -r 'select(.action == "label") | .name' | sort)"
board="$(grep -oE '"agent:[a-z-]+"' "$root/scripts/board/plan" | tr -d '"' | sort -u)"
expect_output "opt-in creates the board's five agent: labels" "$board" echo "$created"

# The triage mapping is §5's: role → label.
row() { grep -E "^\| \`$1\`" "$root/templates/triage-labels.md" | cut -d'|' -f3 | sed 's/^ *//; s/ *$//'; }
expect_output "needs-triage maps to no agent: label" "_(no \`agent:\` label)_" row needs-triage
expect_output "needs-info maps to agent:needs-human" "\`agent:needs-human\`" row needs-info
expect_output "ready-for-agent maps to agent:ready" "\`agent:ready\`" row ready-for-agent
expect_output "ready-for-human maps to agent:needs-human" "\`agent:needs-human\`" row ready-for-human
expect_output "wontfix closes as not planned" "_(close the issue as \"not planned\"; no label)_" row wontfix
finish
