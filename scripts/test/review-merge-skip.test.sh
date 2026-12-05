#!/usr/bin/env bash
set -u
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/lib.sh"
skip="$here/../review/merge-skip"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT

# GET repos/<r>/pulls/<n>, and GET repos/<r>/issues/<n> for the ticket.
pr() { # <state> <head-sha> <head-ref> <base-ref> [<head-repo>]
  jq -n --arg state "$1" --arg sha "$2" --arg head "$3" --arg base "$4" --arg repo "${5:-o/r}" '{
    number: 40, state: $state,
    head: {sha: $sha, ref: $head, repo: {full_name: $repo}},
    base: {ref: $base, repo: {full_name: "o/r"}}}' > "$tmp/pr.json"
}
ticket() { # <state> [<parent>]
  jq -n --arg state "$1" --arg parent "${2-}" '{number: 12, state: $state,
    parent_issue_url: (if $parent == "" then null else "https://api.github.com/repos/o/r/issues/\($parent)" end)}' \
    > "$tmp/ticket.json"
}
run() { "$skip" "${1:-pass}" h1 "$tmp/pr.json" "$tmp/ticket.json"; }

pr open h1 agent/issue-12 agent/spec-7; ticket open 7
expect_output "a passed sub-PR into its spec's integration branch is merged" "" run
expect_status "and that is a decision, not an error" 0 run

expect_output "a fail is not merged" \
  'Review verdict on PR #40 is `fail`; nothing to merge.' run fail

pr open h1 agent/issue-12 main; ticket open
expect_output "a PR into the default branch is the owner's" \
  "PR #40 is into \`main\`, not a spec's integration branch; the owner merges it." run
pr open h1 agent/spec-7 main; ticket open
expect_output "the spec's own PR, into the default branch, is the owner's" \
  "PR #40 is into \`main\`, not a spec's integration branch; the owner merges it." run
pr open h1 agent/issue-12 agent/spec-7x; ticket open 7
expect_output "only an integration branch's exact name counts" \
  "PR #40 is into \`agent/spec-7x\`, not a spec's integration branch; the owner merges it." run

pr open h1 feature/x agent/spec-7; ticket open 7
expect_output "a non-agent PR is the owner's" \
  "PR #40 is not an agent PR of this repo; the owner merges it." run
pr open h1 agent/issue-12 agent/spec-7 fork/r; ticket open 7
expect_output "an agent branch from a fork is the owner's" \
  "PR #40 is not an agent PR of this repo; the owner merges it." run

pr open h1 agent/issue-12 agent/spec-7; ticket closed 7
expect_output "a sub-ticket already closed is left alone" \
  "Ticket #12 is closed; nothing to merge." run
pr open h1 agent/issue-12 agent/spec-7; ticket open 8
expect_output "a ticket of another spec is the owner's" \
  "Ticket #12 is not a sub-ticket of spec #7; the owner merges PR #40." run
pr open h1 agent/issue-12 agent/spec-7; ticket open
expect_output "a ticket with no spec is the owner's" \
  "Ticket #12 is not a sub-ticket of spec #7; the owner merges PR #40." run

pr closed h1 agent/issue-12 agent/spec-7; ticket open 7
expect_output "a closed PR is not merged" "PR #40 is closed; nothing to merge." run
pr open h2 agent/issue-12 agent/spec-7; ticket open 7
expect_output "a PR that moved on from the reviewed head is left to its new review" \
  "PR #40 moved on from h1; its new head gets its own review." run

echo '{"message":"Not Found"}' > "$tmp/error.json"
pr open h1 agent/issue-12 agent/spec-7; ticket open 7
expect_status "a PR that isn't one fails" 1 "$skip" pass h1 "$tmp/error.json" "$tmp/ticket.json"
expect_status "a ticket that isn't one fails" 1 "$skip" pass h1 "$tmp/pr.json" "$tmp/error.json"
expect_status "a missing file fails" 1 "$skip" pass h1 "$tmp/pr.json" "$tmp/absent.json"

finish
