#!/usr/bin/env bash
set -u
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/lib.sh"

# The script runs from a scratch copy, beside a fake opt-in, with a fake gh
# first on the PATH. Both log what they're asked to do; gh logs a secret's
# value from its stdin, the only way the script may pass it.
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/scripts" "$tmp/bin"
cp "$here/../rotate-credentials" "$tmp/scripts/"
cat > "$tmp/scripts/opt-in" <<'SH'
#!/usr/bin/env bash
echo "opt-in $*" >> "$LOG"
[ "$2" != "${FAIL_REPO:-}" ]
SH
cat > "$tmp/bin/gh" <<'SH'
#!/usr/bin/env bash
case "$1 $2" in
  "search repos") printf '%s' "$REPOS" ;;
  "secret set") echo "gh $* < $(cat)" >> "$LOG" ;;
  *) echo "gh $*" >> "$LOG" ;;
esac
SH
chmod +x "$tmp/scripts/opt-in" "$tmp/bin/gh"

# rotate <expiry> [<VAR=value>...]: runs the script with the two credentials
# in its environment (the VARs override them), and prints what it did.
rotate() {
  local expiry="$1"; shift
  : > "$tmp/log"
  env LOG="$tmp/log" PATH="$tmp/bin:$PATH" REPOS=$'owner/a\nowner/b' \
    CLAUDE_CODE_OAUTH_TOKEN=tok BOARD_PAT=pat "$@" \
    "$tmp/scripts/rotate-credentials" "$expiry" > /dev/null 2>&1
  echo "exit $?"; cat "$tmp/log"
}

expect_output "rotates every target repo, then the PAT, then the expiry date" "exit 0
opt-in --rotate owner/a
opt-in --rotate owner/b
gh secret set BOARD_PAT -R the-kwisatz-haderach/sw-factory < pat
gh variable set CREDENTIALS_EXPIRE_ON -R the-kwisatz-haderach/sw-factory --body 2099-01-01" \
  rotate 2099-01-01
expect_output "a repo that fails: the rest still rotate, but the expiry date stays, so the reminder does too" "exit 1
opt-in --rotate owner/a
opt-in --rotate owner/b
gh secret set BOARD_PAT -R the-kwisatz-haderach/sw-factory < pat" \
  rotate 2099-01-01 FAIL_REPO=owner/a
expect_output "no target repos found: writes nothing, since a search that missed them mustn't end the reminder" "exit 1" \
  rotate 2099-01-01 REPOS=
expect_output "no BOARD_PAT: writes nothing, since the two share the expiry date" "exit 1" \
  rotate 2099-01-01 BOARD_PAT=
expect_output "no Claude token: writes nothing" "exit 1" rotate 2099-01-01 CLAUDE_CODE_OAUTH_TOKEN=
expect_output "a date in the past: writes nothing" "exit 1" rotate 2001-01-01
expect_output "a malformed date: writes nothing" "exit 2" rotate 01/01/2099
finish
