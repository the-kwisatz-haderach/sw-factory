#!/usr/bin/env bash
set -u
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/lib.sh"
reminder="$here/../rotation/reminder"

# field <expiry> <today> <field> [<open issue titles JSON>]: that field of
# the decision.
field() { "$reminder" "$1" "$2" <<<"${4:-[]}" | jq -r ".$3"; }
action() { field "$1" "$2" action "${3:-[]}"; }
# steps: the numbered steps of the issue body for a due reminder.
steps() { field 2027-03-01 2026-12-31 body | grep -E '^[0-9]\. '; }
# step <n> <pattern>: the pattern's match in the nth step.
step() { steps | sed -n "${1}p" | grep -oE "$2"; }
count_steps() { steps | wc -l | tr -d ' '; }
body_has() { field 2027-03-01 2026-12-31 body | grep -oE "$1"; }

# A monthly run is at most 31 days after the last, so the reminder opens on
# the first run with 60 or fewer days left: at least 30 remain.
expect_output "61 days left: not yet, the next run still leaves 30" "skip" action 2027-03-02 2026-12-31
expect_output "60 days left: opens" "open" action 2027-03-01 2026-12-31
expect_output "30 days left: opens" "open" action 2027-01-30 2026-12-31
expect_output "expired already: opens" "open" action 2026-12-01 2026-12-31
expect_output "a year left: skips" "skip" action 2027-12-31 2026-12-31

expect_output "an open reminder isn't duplicated" "skip" action 2027-01-30 2026-12-31 '["Rotate credentials"]'
expect_output "other open issues don't count" "open" action 2027-01-30 2026-12-31 '["Rotate credentials soon?", "bug"]'

expect_output "the reason gives the days left, nothing else" "60 days until the credentials expire." \
  field 2027-03-01 2026-12-31 reason
expect_output "the title" "Rotate credentials" field 2027-03-01 2026-12-31 title
expect_output "the body names the expiry date" "expire on 2027-03-01" body_has 'expire on 2027-03-01'
expect_output "the body has three steps" "3" count_steps
expect_output "step 1: a new setup-token" "claude setup-token" step 1 'claude setup-token'
expect_output "step 2: a new board PAT" "BOARD_PAT" step 2 'BOARD_PAT'
expect_output "step 3: run the script" "scripts/rotate-credentials" step 3 'scripts/rotate-credentials'

# Fails closed: a reminder that can't read its date must not skip quietly.
expect_status "no expiry date fails" 1 "$reminder" "" 2026-12-31
expect_status "a malformed expiry date fails" 1 "$reminder" 31/12/2027 2026-12-31
finish
