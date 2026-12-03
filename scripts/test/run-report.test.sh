#!/usr/bin/env bash
set -u
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/lib.sh"
report="$here/../run-report"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT

# A fake gh whose `run download … -D <dir>` writes one transcript artifact.
mkdir -p "$tmp/bin" "$tmp/artifact"
cat > "$tmp/artifact/claude-execution-output.json" <<'JSON'
[
  {"type": "system", "subtype": "init", "model": "claude-opus-5-5"},
  {"type": "assistant", "message": {"content": [
    {"type": "tool_use", "id": "t1", "name": "Bash", "input": {"command": "git log"}}
  ]}},
  {"type": "result", "subtype": "success", "num_turns": 1, "duration_ms": 1000, "total_cost_usd": 0.01}
]
JSON
cat > "$tmp/bin/gh" <<'GH'
#!/usr/bin/env bash
while [ $# -gt 0 ]; do [ "$1" = -D ] && { mkdir -p "$2/run-transcript"; cp "$ARTIFACT" "$2/run-transcript/"; }; shift; done
GH
chmod +x "$tmp/bin/gh"
run() { env ARTIFACT="$tmp/artifact/claude-execution-output.json" PATH="$tmp/bin:$PATH" "$report" "$@"; }

digest="$(printf '%s\n' \
  '== run-transcript/claude-execution-output.json' \
  'Model: claude-opus-5-5' \
  'Result: success, 1 turns, 1 s, $0.01' \
  'Tool calls: Bash 1' \
  'Skills: none' \
  'Permission denials: none')"
expect_output "without --calls, prints the digest only" "$digest" run o/r 1
expect_output "with --calls, lists each call after the digest" \
  "$(printf '%s\n' "$digest" 'Calls:' '1. Bash: git log')" run --calls o/r 1
expect_output "--calls may follow the run id" \
  "$(printf '%s\n' "$digest" 'Calls:' '1. Bash: git log')" run o/r 1 --calls
expect_status "an unknown option fails" 2 run --verbose o/r 1

finish
