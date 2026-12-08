#!/usr/bin/env bash
set -u
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/lib.sh"
setup_corepack="$here/../setup-corepack"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT

# A fake corepack on PATH, logging each call.
mkdir "$tmp/bin"
cat > "$tmp/bin/corepack" <<SH
#!/usr/bin/env bash
echo "\$*" >> "$tmp/calls"
SH
chmod +x "$tmp/bin/corepack"
# calls_after <package.json contents or "none">: the corepack calls a run makes.
calls_after() {
  rm -f "$tmp/calls" "$tmp/package.json"
  [ "$1" = none ] || printf '%s' "$1" > "$tmp/package.json"
  PATH="$tmp/bin:$PATH" "$setup_corepack" "$tmp/package.json" > /dev/null || echo "exit $?"
  cat "$tmp/calls" 2> /dev/null || true
}

expect_output "a target that declares pnpm gets corepack's shims" "enable" \
  calls_after '{"name": "t", "packageManager": "pnpm@9.15.0"}'
expect_output "a target that declares yarn gets corepack's shims" "enable" \
  calls_after '{"packageManager": "yarn@4.5.3"}'
expect_output "a target with no packageManager field is unchanged" "" \
  calls_after '{"name": "t", "scripts": {"test": "node --test"}}'
expect_output "a target with no package.json is unchanged" "" calls_after none
expect_output "a package.json that isn't JSON fails no setup and enables nothing" "" \
  calls_after 'not json {'
expect_output "a packageManager that isn't a string enables nothing" "" \
  calls_after '{"packageManager": {"name": "pnpm"}}'

finish
