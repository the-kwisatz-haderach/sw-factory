#!/usr/bin/env bash
# The review backstop dispatches the stub with only a `pr` input, and the stub
# calls both tasks on every dispatch. The implementer takes a dispatch with no
# ticket as chaining, so without its `!github.event.inputs.pr` a backstop
# review would also claim a ticket, silently. Rework dispatches with all three
# inputs, which the implementer must take and the review must not. This pins
# both sides of each, and the stub template's inputs. Review's rework counts
# rounds from the owners on its allowlist, standing in for the implementer's,
# so the two defaults must match. Handback acts on a PR close, which reaches it
# only if the stub forwards `closed`, and which must not share the review's
# group, where it would cancel a running review. A dispatch with `task:
# explore` is explore's, so none of these dispatches sends `task`: with it,
# the implementer would skip a chain or a rework. Merge, on a pass on a sub-PR,
# chains with no inputs, so only the implementer takes it, and its merge,
# close and dispatch go in that order: a refused merge stops the other two.
set -u
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/lib.sh"
workflows="$here/../../.github/workflows"

# A job's block: from its key to the next job's.
job() { awk -v key="  $2:" '/^  [a-z-]+:$/ { in_job = ($0 == key) } in_job' "$workflows/$1"; }
implement="$(job implementer.yml implement)"
backstop="$(job review.yml backstop)"
review="$(job review.yml review)"
rework="$(job review.yml rework)"
handback="$(job review.yml handback)"
merge="$(job review.yml merge)"
stub="$here/../../templates/factory.yml"

expect_status "the backstop dispatches with the \`pr\` input" 0 \
  grep -qF -- '-f "inputs[pr]=$number"' <<< "$backstop"
expect_status "the review job takes a dispatch with \`pr\` and no ticket" 0 \
  grep -qF '&& github.event.inputs.pr' <<< "$review"
expect_output "the implementer's gate and its concurrency group both refuse a \`pr\` dispatch" 2 \
  sh -c 'grep -cF "!github.event.inputs.pr"' <<< "$implement"
expect_status "rework dispatches with ticket, PR and round" 0 \
  grep -qF -- '-f "inputs[ticket]=$TICKET" -f "inputs[pr]=$PR_NUMBER" -f "inputs[round]=$count"' <<< "$rework"
# The gate spreads a clause over lines and the group keeps it on one: compare
# with the whitespace collapsed.
expect_output "the implementer's gate and its concurrency group both take a rework dispatch" 2 \
  sh -c 'tr -s " \n" "  " | grep -oF "github.event.inputs.ticket && github.event.inputs.pr && github.event.inputs.round" | wc -l | tr -d " "' \
  <<< "$implement"
expect_status "the review job refuses a dispatch with a ticket" 0 \
  grep -qF '&& !github.event.inputs.ticket' <<< "$review"
chain="$(awk '/^      - name: Chain/ { s = 1; next } s && /^      - name: / { exit } s' <<< "$implement")"
expect_status "the implementer chains through its chain script" 0 \
  grep -qF '"$FACTORY/scripts/implementer/chain" "$ROUTE"' <<< "$chain"
expect_status "which dispatches with no inputs" 0 \
  grep -qE -- '/dispatches" -f ref="\$DEFAULT_BRANCH" > /dev/null; then$' "$here/../implementer/chain"
expect_status "merge chains with a dispatch with no inputs" 0 \
  grep -qE -- '/dispatches" -f ref="\$DEFAULT_BRANCH"; then$' <<< "$merge"
expect_status "merge's dispatch sends no input, so review and rework don't take it" 1 \
  grep -qF 'inputs[' <<< "$merge"
expect_status "merge acts on a pass" 0 \
  grep -qxF "    if: needs.post.outputs.verdict == 'pass'" <<< "$merge"
expect_status "rework acts on a fail" 0 \
  grep -qxF "    if: needs.post.outputs.verdict == 'fail'" <<< "$rework"
# Merge, then close the sub-ticket, then dispatch: a refused merge fails the
# step before the close and the dispatch. scripts/review/merge-sub-pr merges
# and then closes (its own test pins that, and its exit on a refusal), so the
# job calls it, stops on its failure, and only then dispatches.
order="$(grep -noE '"\$factory/scripts/review/merge-sub-pr"|exit 1|/dispatches"' <<< "$merge" | cut -d: -f2 | tr '\n' ',')"
expect_output "merge merges and closes the sub-ticket, stops on a failure, then dispatches" \
  "\"\$factory/scripts/review/merge-sub-pr\",exit 1,/dispatches\",exit 1," echo "$order"
for dispatcher in backstop rework chain merge; do
  expect_status "the $dispatcher dispatch sends no \`task\`" 1 grep -qF 'inputs[task]' <<< "${!dispatcher}"
done
for input in ticket pr round; do
  expect_status "the stub template declares the \`$input\` input" 0 \
    grep -qE "^      $input:$" "$stub"
done
expect_status "handback acts on a PR close" 0 \
  grep -qF "github.event.action == 'closed'" <<< "$handback"
expect_status "the stub template forwards PR closes" 0 \
  grep -qE '^    types: \[([a-z_]+, )*closed(, [a-z_]+)*\]$' \
  <<< "$(awk '/^  pull_request:$/ { getline; print }' "$stub")"
expect_status "a PR close gets a review group of its own run" 0 \
  grep -qF "review-\${{ (github.event.action != 'closed' && github.event.pull_request.number)" <<< "$review"

# The first `default:` after the `allowlist` input's key.
default() { awk '/^      allowlist:$/ { in_input = 1 } in_input && /^        default:/ { print; exit }' "$workflows/$1"; }
expect_status "both tasks default to the same allowlist" 0 \
  sh -c '[ -n "$1" ] && [ "$1" = "$2" ]' _ "$(default implementer.yml)" "$(default review.yml)"

finish
