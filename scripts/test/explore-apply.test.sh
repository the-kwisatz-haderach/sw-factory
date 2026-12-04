#!/usr/bin/env bash
set -u
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/lib.sh"
apply="$here/../explore/apply"

# The writes are to-apply's and after-failure's decisions, tested there. This
# pins the wrapper: per write, the comment first and then the label move, in
# the decision's order; and that it stops at the first write GitHub refuses.
# A fake gh first on the PATH logs its arguments and what it read on stdin;
# FAIL_ON makes the call whose arguments contain it fail.
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/bin"
cat > "$tmp/bin/gh" <<'SH'
#!/usr/bin/env bash
case "$*" in *--body-file*) echo "gh $* <<< $(cat)" >> "$LOG" ;; *) echo "gh $*" >> "$LOG" ;; esac
if [ -n "${FAIL_ON:-}" ] && [[ "$*" == *"$FAIL_ON"* ]]; then echo "HTTP 502" >&2; exit 1; fi
SH
chmod +x "$tmp/bin/gh"
run() { : > "$tmp/log"; env LOG="$tmp/log" PATH="$tmp/bin:$PATH" "$@" "$apply" "$tmp/decision.json"; }

cat > "$tmp/decision.json" <<'JSON'
{"writes": [
  {"ticket": 5, "comment": "Finding for 5", "remove": "agent:in-progress", "add": "agent:ready"},
  {"ticket": 6, "comment": "Finding for 6", "remove": "agent:in-progress", "add": "agent:needs-human"}
], "summary": "Posted 2 findings: 1 to Ready, 1 to Needs human."}
JSON
expect_output "prints each move it made" "$(printf '%s\n' \
  "Ticket #5: agent:in-progress -> agent:ready." "Ticket #6: agent:in-progress -> agent:needs-human.")" run
expect_output "comments, then moves the label, ticket by ticket" "$(printf '%s\n' \
  "gh issue comment 5 --body-file - <<< Finding for 5" \
  "gh issue edit 5 --remove-label agent:in-progress --add-label agent:ready" \
  "gh issue comment 6 --body-file - <<< Finding for 6" \
  "gh issue edit 6 --remove-label agent:in-progress --add-label agent:needs-human")" cat "$tmp/log"

# A refused comment leaves its ticket where it is: no move without the comment.
expect_status "a refused write fails the run" 1 run FAIL_ON="comment 5"
expect_output "and nothing after it is written" "gh issue comment 5 --body-file - <<< Finding for 5" cat "$tmp/log"

echo '{"writes": []}' > "$tmp/decision.json"
expect_output "no writes, no calls" "" run
echo 'not json' > "$tmp/decision.json"
expect_status "a decision that isn't one is refused" 2 run
expect_output "before any call" "" cat "$tmp/log"
expect_status "no decision file is refused" 2 env LOG="$tmp/log" PATH="$tmp/bin:$PATH" "$apply"

# All three of explore's write steps (the hand-backs, the findings and
# report-failure) make their writes here and nowhere else.
workflow="$here/../../.github/workflows/explore.yml"
expect_output "explore's write steps all call apply" 3 grep -cE 'scripts/explore/apply" |scripts/explore/apply "' "$workflow"
expect_output "and none comments itself" 0 grep -c 'gh issue comment' "$workflow"
finish
