#!/usr/bin/env bash
set -u
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/lib.sh"
calls="$here/../transcript-calls"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT

cat > "$tmp/run.json" <<'JSON'
[
  {"type": "system", "subtype": "init", "model": "claude-opus-5-5"},
  {"type": "assistant", "message": {"content": [
    {"type": "text", "text": "Reading the repo."},
    {"type": "tool_use", "id": "t1", "name": "Skill", "input": {"skill": "factory:tdd"}},
    {"type": "tool_use", "id": "t2", "name": "Bash", "input": {"command": "ls src\ngit log --oneline", "description": "Survey"}}
  ]}},
  {"type": "user", "message": {"content": [
    {"type": "tool_result", "tool_use_id": "t1", "content": "Launching skill"},
    {"type": "tool_result", "tool_use_id": "t2", "content": "src/a.js"}
  ]}},
  {"type": "assistant", "message": {"content": [
    {"type": "tool_use", "id": "t3", "name": "Read", "input": {"file_path": "/w/src/missing.js"}},
    {"type": "tool_use", "id": "t4", "name": "Grep", "input": {"pattern": "import", "path": "src"}},
    {"type": "tool_use", "id": "t5", "name": "Bash", "input": {"command": "for f in src/*; do cat \"$f\"; done"}},
    {"type": "tool_use", "id": "t6", "name": "Agent", "input": {"description": "Walk the codebase", "prompt": "long"}}
  ]}},
  {"type": "user", "message": {"content": [
    {"type": "tool_result", "tool_use_id": "t3", "is_error": true, "content": "File does not exist."},
    {"type": "tool_result", "tool_use_id": "t4", "content": "src/a.js"},
    {"type": "tool_result", "tool_use_id": "t5", "is_error": true, "content": "Permission denied"},
    {"type": "tool_result", "tool_use_id": "t6", "content": "done"}
  ]}},
  {"type": "result", "subtype": "success", "num_turns": 4,
   "permission_denials": [{"tool_name": "Bash", "tool_use_id": "t5",
     "tool_input": {"command": "for f in src/*; do cat \"$f\"; done"}}]}
]
JSON
expected="$(printf '%s\n' \
  '1. Skill: factory:tdd' \
  '2. Bash: ls src git log --oneline' \
  '3. Read: /w/src/missing.js [error]' \
  '4. Grep: import' \
  '5. Bash: for f in src/*; do cat "$f"; done [denied]' \
  '6. Agent: Walk the codebase')"
expect_output "lists each call in order, with its input, errors and denials" "$expected" "$calls" "$tmp/run.json"

cat > "$tmp/long.json" <<JSON
[{"type": "assistant", "message": {"content": [
  {"type": "tool_use", "id": "t1", "name": "Bash", "input": {"command": "echo $(printf 'x%.0s' $(seq 1 250))"}},
  {"type": "tool_use", "id": "t2", "name": "TodoWrite", "input": {"todos": []}}
]}}]
JSON
expected="$(printf '%s\n' "1. Bash: echo $(printf 'x%.0s' $(seq 1 194))…" '2. TodoWrite')"
expect_output "a long input is cut to 200 characters, and a call with no summary input names only the tool" \
  "$expected" "$calls" "$tmp/long.json"

echo '[{"type": "system", "subtype": "init"}]' > "$tmp/none.json"
expect_output "a run with no tool calls says so" "No tool calls." "$calls" "$tmp/none.json"

expect_status "a missing transcript fails" 1 "$calls" "$tmp/absent.json"

finish
