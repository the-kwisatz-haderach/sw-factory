#!/usr/bin/env bash
# The spec's integration branch: cut from the default branch's tip by the
# first run that needs it, reused as it is by every later one, and never
# moved. Against a stub gh that logs every call.
set -u
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/lib.sh"
script="$here/../implementer/integration-branch"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

# The stub's remote: STATE is `missing` (no integration branch), `exists`
# (at bbb) or `race` (missing when read, made by another run before the
# write). The default branch `main` is at aaa.
mkdir "$tmp/bin"
cat > "$tmp/bin/gh" <<'EOF'
#!/usr/bin/env bash
echo "gh $*" >> "$LOG"
case "$*" in
  "api repos/o/r/git/ref/heads/main --jq .object.sha") echo aaa ;;
  "api repos/o/r/git/ref/heads/agent/spec-9 --jq .object.sha")
    if [ "$STATE" = exists ] || { [ "$STATE" = race ] && grep -q POST "$LOG"; }; then echo bbb; else exit 1; fi ;;
  "api -X POST repos/o/r/git/refs -f ref=refs/heads/agent/spec-9 -f sha=aaa")
    if [ "$STATE" = missing ]; then echo '{}'; else echo 'Reference already exists' >&2; exit 1; fi ;;
  *) echo "unexpected gh $*" >&2; exit 1 ;;
esac
EOF
chmod +x "$tmp/bin/gh"
run() { : > "$tmp/log"; PATH="$tmp/bin:$PATH" GH_REPO=o/r STATE="$1" LOG="$tmp/log" "$script" "$2" main; }
writes() { grep -c POST "$tmp/log"; }

expect_output "a missing integration branch is cut from the default branch's tip" "created agent/spec-9 at aaa" \
  run missing agent/spec-9
expect_output "it is written once" 1 writes
expect_output "an existing integration branch is reused" "reused agent/spec-9 at bbb" run exists agent/spec-9
expect_output "and nothing is written" 0 writes
expect_output "a branch made by another run between the read and the write is reused" "reused agent/spec-9 at bbb" \
  run race agent/spec-9
expect_status "a branch that isn't an integration branch is refused" 2 run missing main
expect_status "so is a malformed one" 2 run missing agent/spec-x
expect_output "before any call" "" cat "$tmp/log"
finish
