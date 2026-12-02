#!/usr/bin/env bash
set -u
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/lib.sh"
state="$here/../opt-in-stub-state"
template="$here/../../templates/factory.yml"

tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
# The stub as an owner leaves it after deleting the architecture-scan job,
# the template's last: everything above the job, without the blank line
# before it.
awk '/^  architecture-scan:$/ { exit } { print }' "$template" | sed '$d' > "$tmp/no-job.yml"
grep -vxF '    - cron: "0 3 */2 * *"' "$tmp/no-job.yml" > "$tmp/no-cron.yml"
grep -vxF -e '    # The architecture scan, every other day (two days running after a' -e '    # 31-day month).' \
  "$tmp/no-cron.yml" > "$tmp/no-cron-comment.yml"
{ cat "$tmp/no-job.yml"; echo; } > "$tmp/trailing-blank.yml"
grep -vxF '    - cron: "0 3 */2 * *"' "$template" > "$tmp/cron-only.yml"
sed 's|implementer.yml@main|implementer.yml@v0|' "$tmp/no-job.yml" > "$tmp/older.yml"
awk '/^  review:$/ { skip = 1 } /^  architecture-scan:$/ { skip = 0 } !skip' "$template" > "$tmp/no-review.yml"

expect_output "the template itself: current" "current" "$state" "$template" "$template"
expect_output "the architecture-scan job deleted: current, without the scan" "current-without-scan" \
  "$state" "$tmp/no-job.yml" "$template"
expect_output "the job and its cron deleted: current, without the scan" "current-without-scan" \
  "$state" "$tmp/no-cron.yml" "$template"
expect_output "the job, its cron and the cron's comment deleted: current, without the scan" "current-without-scan" \
  "$state" "$tmp/no-cron-comment.yml" "$template"
expect_output "a blank line left at the end: still current, without the scan" "current-without-scan" \
  "$state" "$tmp/trailing-blank.yml" "$template"
expect_output "only the scan's cron deleted: outdated" "outdated" "$state" "$tmp/cron-only.yml" "$template"
expect_output "the scan deleted from an older stub: outdated" "outdated" "$state" "$tmp/older.yml" "$template"
expect_output "another job deleted: outdated" "outdated" "$state" "$tmp/no-review.yml" "$template"
expect_status "no stub file: fails" 1 "$state" "$tmp/absent.yml" "$template"
finish
