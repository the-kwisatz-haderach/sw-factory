#!/usr/bin/env bash
set -u
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/lib.sh"
route="$here/../decompose/route"
file="$here/../decompose/file"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT

# route_of <line>: the route of a filing whose summary line is <line>.
route_of() { printf '%s\n' "$1" > "$tmp/decomposed.txt"; "$route" "$tmp/decomposed.txt"; }

expect_output "sub-tickets filed is done" "done" route_of "Filed 3 sub-tickets of #40: #41, #42, #43."
expect_output "a hand-back is needs-human" "needs-human" route_of "Handed spec #40 back to Needs human; filed nothing."
expect_status "a line the filing never writes is refused" 1 route_of "Something else."
expect_status "so is an empty file" 1 route_of ""
expect_status "and no file" 1 "$route" "$tmp/missing.txt"

# The other side of the contract: the summary lines scripts/decompose/file
# prints last, each the route of what it did. A fake gh answers each create.
# It drains stdin only for a call that sends a body (`--input -`,
# `--body-file -`): the others would wait on the test's own stdin, which
# outside CI may never end.
mkdir "$tmp/bin"
cat > "$tmp/bin/gh" <<'SH'
#!/usr/bin/env bash
case " $* " in *" --input - "*|*" --body-file - "*) cat > /dev/null ;; esac
if [ "$*" = "api -X POST repos/o/r/issues --input -" ]; then echo '{"id": 9001, "number": 41}'; fi
SH
chmod +x "$tmp/bin/gh"
# filed_route <plan>: the route of the summary line file prints for <plan>.
filed_route() {
  printf '%s\n' "$1" > "$tmp/plan.json"
  env GH_REPO=o/r PATH="$tmp/bin:$PATH" "$file" "$tmp/plan.json" | tail -n1 > "$tmp/decomposed.txt"
  "$route" "$tmp/decomposed.txt"
}
expect_output "the filing's summary after filing reads as done" "done" filed_route \
  '{"ok": true, "spec": 40, "tickets": [{"title": "T", "body": "B", "blockedBy": []}], "comment": "c", "remove": "agent:in-progress", "add": "agent:spec"}'
expect_output "the filing's summary after a hand-back reads as needs-human" "needs-human" filed_route \
  '{"ok": true, "spec": 40, "tickets": [], "comment": "c", "remove": "agent:in-progress", "add": "agent:needs-human"}'

finish
