#!/usr/bin/env bash
set -u
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/lib.sh"
decide="$here/../architecture-scan/gate-decide"

# decide <open candidates JSON> <field>: that field of the decision.
decide() { "$decide" <<< "$1" | jq -r ".$2"; }

expect_output "an open candidate: skips" "skip" decide '[{"number": 7}]' action
expect_output "the reason names the open candidate" "#7 is an open architecture candidate." \
  decide '[{"number": 7}]' reason
expect_output "two open candidates: skips, naming both" "#7, #9 are open architecture candidates." \
  decide '[{"number": 7}, {"number": 9}]' reason
expect_output "no candidate open: proceeds" "proceed" decide '[]' action
expect_output "the reason says none is open" "No architecture candidate is open." decide '[]' reason

# Fails closed: anything but a list of issues is never a reason to scan.
expect_status "not a list: fails" 1 "$decide" <<< '{"message": "Bad credentials"}'
expect_status "an issue without a number: fails" 1 "$decide" <<< '[{"title": "x"}]'
expect_status "no input: fails" 1 "$decide" < /dev/null
finish
