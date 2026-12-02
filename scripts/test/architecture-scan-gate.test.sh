#!/usr/bin/env bash
set -u
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/lib.sh"
gate="$here/../architecture-scan/gate"

# The decision is gate-decide's, tested there. This pins the wrapper: what it
# asks GitHub, that it hands the answer on, and that it fails closed. A fake
# gh first on the PATH logs its arguments and answers ANSWER; FAIL makes it
# fail.
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/bin"
cat > "$tmp/bin/gh" <<'SH'
#!/usr/bin/env bash
echo "gh $*" >> "$LOG"
[ -z "${FAIL:-}" ] || { echo "HTTP 502" >&2; exit 1; }
echo "$ANSWER"
SH
chmod +x "$tmp/bin/gh"
gate() { env LOG="$tmp/log" PATH="$tmp/bin:$PATH" "$@" "$gate" o/r; }

: > "$tmp/log"
expect_output "decides on what GitHub answers" '{"action":"skip","reason":"#7 is an open architecture candidate."}' \
  gate ANSWER='[{"number": 7}]'
expect_output "asks for the repo's open issues labelled architecture-candidate" \
  "gh issue list -R o/r --state open --label architecture-candidate --limit 100 --json number" cat "$tmp/log"

# Fails closed: a gate that can't read the issues mustn't scan.
expect_status "gh failing fails the gate" 1 gate FAIL=1 ANSWER='[]'
expect_status "no repo fails the gate" 1 env ANSWER='[]' LOG=/dev/null PATH="$tmp/bin:$PATH" "$gate"
finish
