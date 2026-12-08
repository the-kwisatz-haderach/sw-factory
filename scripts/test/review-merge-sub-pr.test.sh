#!/usr/bin/env bash
set -u
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/lib.sh"
merge="$here/../review/merge-sub-pr"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT

# A fake gh logs each call, with any body it reads, and answers the merge
# with a commit SHA, or refuses it when MERGE_REFUSED is set.
mkdir "$tmp/bin"
cat > "$tmp/bin/gh" <<'SH'
#!/usr/bin/env bash
echo "gh $*" >> "$LOG"
case "$*" in
  *"/merge "*) [ -z "${MERGE_REFUSED:-}" ] || exit 1; echo abc123 ;;
  *"--body-file -"*) cat >> "$LOG" ;;
esac
SH
chmod +x "$tmp/bin/gh"
echo '{"number": 74, "head": {"sha": "f00", "ref": "agent/issue-72"}, "base": {"ref": "agent/spec-71"}}' > "$tmp/pr.json"
# run <VAR=value...> <args...>
run() {
  : > "$tmp/log"
  env LOG="$tmp/log" PATH="$tmp/bin:$PATH" GH_REPO=o/r RUN_URL=https://run GITHUB_SERVER_URL=https://github.com "$@"
}

expect_output "a merge says so" "Merged PR #74 into \`agent/spec-71\` (abc123) and closed #72." \
  run "$merge" "$tmp/pr.json" 72 agent:in-progress
expect_output "merges with a merge commit at the head, closes the ticket, then drops the held label" "$(printf '%s\n' \
  'gh api -X PUT repos/o/r/pulls/74/merge -f merge_method=merge -f sha=f00 --jq .sha' \
  'gh issue close 72 --reason completed --comment The automated review passed PR #74, so the factory merged it into `agent/spec-71` as https://github.com/o/r/commit/abc123 and closed this sub-ticket (ADR 0002).' \
  '' \
  'Run: https://run' \
  'gh issue edit 72 --remove-label agent:in-progress')" cat "$tmp/log"

expect_status "a refused merge exits 3" 3 run MERGE_REFUSED=1 "$merge" "$tmp/pr.json" 72 agent:in-review
expect_output "and hands the ticket from the held label to a human" \
  "gh issue edit 72 --remove-label agent:in-review --add-label agent:needs-human" grep "issue edit" "$tmp/log"
expect_output "and closes nothing" "" grep "issue close" "$tmp/log"
expect_output "its comment says re-adding agent:ready merges the passed PR" \
  "- If a repository setting refused it (merge commits must be allowed, and no branch rule may block the factory's merge), fix the setting and re-add \`agent:ready\`: the factory merges the PR its review passed, with no new agent run." \
  grep "repository setting" "$tmp/log"
expect_output "and says how to clear a conflict" \
  "- If the PR conflicts with \`agent/spec-71\`, merge \`agent/spec-71\` into \`agent/issue-72\` and push: the new head gets its own review, which merges the PR when it passes." \
  grep "conflicts with" "$tmp/log"

echo '{"message": "Not Found"}' > "$tmp/bad.json"
expect_status "a PR file that isn't a PR exits 2" 2 run "$merge" "$tmp/bad.json" 72 agent:in-review
expect_output "before any write" "" cat "$tmp/log"
expect_status "a missing label exits 2" 2 run "$merge" "$tmp/pr.json" 72

finish
