#!/usr/bin/env bash
set -u
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/lib.sh"
outcome="$here/../langfuse/outcome"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT

expect_output "implementer: a clean done" "done" "$outcome" implementer "" success "done"
expect_output "implementer: the agent's needs-human" "needs-human" "$outcome" implementer "" success needs-human
expect_output "implementer: a branch that changes ## Checks goes to a human" "needs-human" "$outcome" implementer "" success checks-changed
expect_output "implementer: a route, then a later step broke" "failed" "$outcome" implementer "" failure "done"
expect_output "implementer: cancelled before a route" "failed" "$outcome" implementer "" cancelled ""
expect_output "implementer: the usage limit wins over the job's status" "usage-limited" "$outcome" implementer true failure ""

echo '{"outcome": "fail", "reason": "breaks the build"}' > "$tmp/fail.json"
echo '{"outcome": "pass"}' > "$tmp/pass.json"
echo '{"outcome": "maybe"}' > "$tmp/odd.json"
expect_output "review: a verdict is done, with the verdict" "done fail" "$outcome" review "" success "$tmp/fail.json"
expect_output "review: a pass" "done pass" "$outcome" review "" success "$tmp/pass.json"
expect_output "review: an outcome file the post job would refuse is failed" "failed" "$outcome" review "" success "$tmp/odd.json"
expect_output "review: no outcome file is failed" "failed" "$outcome" review "" success "$tmp/absent.json"
expect_output "review: a broken job is failed, whatever the file says" "failed" "$outcome" review "" failure "$tmp/pass.json"
expect_output "review: the usage limit" "usage-limited" "$outcome" review true failure "$tmp/pass.json"

# A scan has no outcome file: a run that got through filing is done, however
# many candidates it filed.
expect_output "architecture scan: a clean run is done" "done" "$outcome" architecture-scan "" success
expect_output "architecture scan: a broken run is failed" "failed" "$outcome" architecture-scan "" failure
expect_output "architecture scan: the usage limit" "usage-limited" "$outcome" architecture-scan true failure

expect_status "an unknown task is refused" 2 "$outcome" other "" success "done"

finish
