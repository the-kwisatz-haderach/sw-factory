#!/usr/bin/env bash
set -u
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/lib.sh"
should_chain="$here/../explore/should-chain"

# Arguments: the posting step's outcome, whether the run hit the usage limit,
# and the next batch as `main.ts --batch` prints it (`[]` for none left).
expect_status "a clean run with Exploring tickets left chains" 0 "$should_chain" success false '[7,9]'
expect_output "says which tickets wait" "yes: #7, #9 wait in Exploring" "$should_chain" success false '[7,9]'
expect_status "a clean run with none left doesn't chain" 1 "$should_chain" success false '[]'
expect_output "says none is left" "no: no \`agent:explore\` ticket remains" "$should_chain" success false '[]'
expect_status "a failed run doesn't chain" 1 "$should_chain" failure false '[7]'
expect_status "a cancelled run doesn't chain" 1 "$should_chain" cancelled false '[7]'
expect_status "a run that posted nothing doesn't chain" 1 "$should_chain" skipped false '[7]'
expect_status "a usage-limited run doesn't chain" 1 "$should_chain" success true '[7]'
expect_output "says the limit stopped it" "no: the run hit the usage limit" "$should_chain" success true '[7]'
expect_status "a batch that isn't a list of tickets doesn't chain" 1 "$should_chain" success false 'oops'
expect_status "an empty batch argument doesn't chain" 1 "$should_chain" success false ''

finish
