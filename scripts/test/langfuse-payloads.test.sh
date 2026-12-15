#!/usr/bin/env bash
set -u
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/lib.sh"
payloads="$here/../langfuse/payloads"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT

# Run 45984162213, attempt 1: its trace id is the run id and the attempt in
# hex, worked out with printf '%024x%08x'.
trace=000000000000000ab4dea1a500000001

cat > "$tmp/attrs.json" <<'JSON'
{"repo": "o/r", "task": "implementer", "ticket": "12", "pr": "34",
 "run_id": "45984162213", "run_attempt": "1", "run_url": "https://github.com/o/r/actions/runs/45984162213",
 "user": "alice",
 "round": "1", "skills": ["`tdd`: factory (`factory:tdd` at 0123456)"], "outcome": "done", "verdict": ""}
JSON
jq '.task = "review" | .outcome = "done" | .verdict = "fail"' "$tmp/attrs.json" > "$tmp/review-attrs.json"

# A turn that runs Bash and a sub-agent in parallel, the sub-agent's own
# turn, a turn whose Skill call errors, and a last turn; each turn streamed
# as one message per content block, sharing the API message id and usage.
cat > "$tmp/run.json" <<'JSON'
[
  {"type": "system", "subtype": "init", "model": "claude-sonnet-5-5"},
  {"type": "assistant", "timestamp": "2026-11-27T10:41:41.133Z", "parent_tool_use_id": null,
   "message": {"id": "msg_A", "model": "claude-sonnet-5-5", "stop_reason": "tool_use",
     "usage": {"input_tokens": 2, "output_tokens": 16, "cache_read_input_tokens": 100, "cache_creation_input_tokens": 50},
     "content": [{"type": "text", "text": "Reading."}]}},
  {"type": "assistant", "timestamp": "2026-11-27T10:41:42.000Z", "parent_tool_use_id": null,
   "message": {"id": "msg_A", "model": "claude-sonnet-5-5", "stop_reason": "tool_use",
     "usage": {"input_tokens": 2, "output_tokens": 16, "cache_read_input_tokens": 100, "cache_creation_input_tokens": 50},
     "content": [{"type": "tool_use", "id": "toolu_1", "name": "Bash", "input": {"command": "ls"}}]}},
  {"type": "assistant", "timestamp": "2026-11-27T10:41:42.500Z", "parent_tool_use_id": null,
   "message": {"id": "msg_A", "model": "claude-sonnet-5-5", "stop_reason": "tool_use",
     "usage": {"input_tokens": 2, "output_tokens": 16, "cache_read_input_tokens": 100, "cache_creation_input_tokens": 50},
     "content": [{"type": "tool_use", "id": "toolu_2", "name": "Agent", "input": {"description": "look", "prompt": "find x"}}]}},
  {"type": "user", "timestamp": "2026-11-27T10:41:43.000Z", "parent_tool_use_id": null,
   "message": {"role": "user", "content": [{"type": "tool_result", "tool_use_id": "toolu_1", "content": "a\nb", "is_error": false}]}},
  {"type": "user", "timestamp": "2026-11-27T10:41:43.100Z", "parent_tool_use_id": "toolu_2",
   "message": {"role": "user", "content": [{"type": "text", "text": "find x"}]}},
  {"type": "assistant", "timestamp": "2026-11-27T10:41:44.000Z", "parent_tool_use_id": "toolu_2",
   "message": {"id": "msg_S", "model": "claude-haiku-5-5", "stop_reason": "end_turn",
     "usage": {"input_tokens": 3, "output_tokens": 4},
     "content": [{"type": "text", "text": "found"}]}},
  {"type": "user", "timestamp": "2026-11-27T10:41:45.000Z", "parent_tool_use_id": null,
   "message": {"role": "user", "content": [{"type": "tool_result", "tool_use_id": "toolu_2", "content": [{"type": "text", "text": "x is here"}]}]}},
  {"type": "assistant", "timestamp": "2026-11-27T10:41:46.000Z", "parent_tool_use_id": null,
   "message": {"id": "msg_B", "model": "claude-sonnet-5-5", "stop_reason": "tool_use",
     "usage": {"input_tokens": 1, "output_tokens": 1},
     "content": [{"type": "tool_use", "id": "toolu_3", "name": "Skill", "input": {"skill": "factory:tdd"}}]}},
  {"type": "user", "timestamp": "2026-11-27T10:41:46.500Z", "parent_tool_use_id": null,
   "message": {"role": "user", "content": [{"type": "tool_result", "tool_use_id": "toolu_3", "content": "denied", "is_error": true}]}},
  {"type": "assistant", "timestamp": "2026-11-27T10:41:48.000Z", "parent_tool_use_id": null,
   "message": {"id": "msg_C", "model": "claude-sonnet-5-5", "stop_reason": "end_turn",
     "usage": {"input_tokens": 5, "output_tokens": 6},
     "content": [{"type": "text", "text": "Done."}]}},
  {"type": "result", "subtype": "success", "num_turns": 4, "duration_ms": 7000, "total_cost_usd": 0.12, "result": "Done."}
]
JSON

"$payloads" "$tmp/run.json" "$tmp/attrs.json" > "$tmp/out.ndjson" 2> "$tmp/err" || cat "$tmp/err"
"$payloads" "$tmp/run.json" "$tmp/review-attrs.json" > "$tmp/review.ndjson" 2> /dev/null

# Every span of every trace request, flattened.
spans() { jq -c 'select(.path == "/api/public/otel/v1/traces") | .body.resourceSpans[].scopeSpans[].spans[]' "$1"; }
attr() { jq -r --arg k "$1" '.attributes[] | select(.key == $k) | .value | .stringValue // .intValue // (.arrayValue.values | map(.stringValue) | join(","))'; }
span() { spans "$tmp/out.ndjson" | jq -c --arg id "$1" 'select(.spanId == $id)'; }

expect_output "one trace: the run, a generation per turn, a span per tool call, nested by caller" \
  "0000000000000001 - agent implementer #12
0000000000000002 0000000000000001 generation assistant
0000000000000003 0000000000000002 tool Bash
0000000000000004 0000000000000002 tool Agent
0000000000000005 0000000000000004 generation assistant
0000000000000006 0000000000000001 generation assistant
0000000000000007 0000000000000006 tool Skill factory:tdd
0000000000000008 0000000000000001 generation assistant" \
  bash -c "$(declare -f spans); spans '$tmp/out.ndjson' | jq -r '[.spanId, (.parentSpanId // \"-\"), (.attributes[] | select(.key == \"langfuse.observation.type\") | .value.stringValue), .name] | join(\" \")' | sort"

expect_output "every span is in the run's trace" "$trace" \
  bash -c "$(declare -f spans); spans '$tmp/out.ndjson' | jq -r .traceId | sort -u"

# Langfuse filters and totals by user per observation, not per trace.
expect_output "every span carries the user" "8 alice" \
  bash -c "$(declare -f spans attr); spans '$tmp/out.ndjson' | attr langfuse.user.id | sort | uniq -c | awk '{print \$1, \$2}'"
jq '.user = ""' "$tmp/attrs.json" > "$tmp/no-user-attrs.json"
"$payloads" "$tmp/run.json" "$tmp/no-user-attrs.json" > "$tmp/no-user.ndjson"
expect_status "a run no one started has no user attribute" 1 grep -q 'langfuse.user.id' "$tmp/no-user.ndjson"

expect_output "the root carries the session and the run's attributes" \
  "o/r#12
implementer #12
implementer
o/r
implementer
12
34
45984162213
https://github.com/o/r/actions/runs/45984162213
1
\`tdd\`: factory (\`factory:tdd\` at 0123456)" \
  bash -c "$(declare -f spans span attr); tmp='$tmp'; for k in langfuse.session.id langfuse.trace.name langfuse.trace.tags langfuse.trace.metadata.repo langfuse.trace.metadata.task langfuse.trace.metadata.ticket langfuse.trace.metadata.pr langfuse.trace.metadata.run_id langfuse.trace.metadata.run_url langfuse.trace.metadata.rework_round langfuse.trace.metadata.skills; do span 0000000000000001 | attr \$k; done"

expect_output "the root spans the run and ends on the result" \
  "1795776101133000000 1795776108000000000 Done." \
  bash -c "$(declare -f spans span attr); tmp='$tmp'; s=\"\$(span 0000000000000001)\"; echo \"\$(jq -r '.startTimeUnixNano + \" \" + .endTimeUnixNano' <<< \"\$s\") \$(attr langfuse.observation.output <<< \"\$s\")\""

expect_output "a turn's generation: its model, its usage once (not per chunk), all its blocks as output" \
  "claude-sonnet-5-5
{\"input\":2,\"output\":16,\"cache_read_input_tokens\":100,\"cache_creation_input_tokens\":50}
text,tool_use,tool_use
1795776101133000000 1795776102500000000" \
  bash -c "$(declare -f spans span attr); tmp='$tmp'; s=\"\$(span 0000000000000002)\"; attr langfuse.observation.model.name <<< \"\$s\"; attr langfuse.observation.usage_details <<< \"\$s\"; attr langfuse.observation.output <<< \"\$s\" | jq -r 'map(.type) | join(\",\")'; jq -r '.startTimeUnixNano + \" \" + .endTimeUnixNano' <<< \"\$s\""

expect_output "a later turn's input is the tool results it read, and it starts at the last of them" \
  "toolu_1,toolu_2
1795776105000000000 1795776106000000000" \
  bash -c "$(declare -f spans span attr); tmp='$tmp'; s=\"\$(span 0000000000000006)\"; attr langfuse.observation.input <<< \"\$s\" | jq -r 'map(.tool_use_id) | join(\",\")'; jq -r '.startTimeUnixNano + \" \" + .endTimeUnixNano' <<< \"\$s\""

expect_output "a sub-agent's turn reads its prompt as input" '[{"type":"text","text":"find x"}]' \
  bash -c "$(declare -f spans span attr); tmp='$tmp'; span 0000000000000005 | attr langfuse.observation.input"

expect_output "a tool call: its input, its result as output, from the call to the result" \
  '{"command":"ls"}
a
b
1795776102000000000 1795776103000000000' \
  bash -c "$(declare -f spans span attr); tmp='$tmp'; s=\"\$(span 0000000000000003)\"; attr langfuse.observation.input <<< \"\$s\"; attr langfuse.observation.output <<< \"\$s\"; jq -r '.startTimeUnixNano + \" \" + .endTimeUnixNano' <<< \"\$s\""

expect_output "a result given as text blocks reads as their text" "x is here" \
  bash -c "$(declare -f spans span attr); tmp='$tmp'; span 0000000000000004 | attr langfuse.observation.output"

expect_output "a tool call that errored is an error" "ERROR 2" \
  bash -c "$(declare -f spans span attr); tmp='$tmp'; s=\"\$(span 0000000000000007)\"; echo \"\$(attr langfuse.observation.level <<< \"\$s\") \$(jq -r .status.code <<< \"\$s\")\""

expect_output "units: the trace and its eight observations" "9" \
  jq -s 'map(select(.path == "/api/public/otel/v1/traces") | .units) | add' "$tmp/out.ndjson"

expect_output "an implementer run is scored on its outcome" \
  "{\"id\":\"$trace-outcome\",\"traceId\":\"$trace\",\"name\":\"outcome\",\"value\":\"done\",\"dataType\":\"CATEGORICAL\"} 1" \
  jq -r 'select(.path == "/api/public/scores") | "\(.body | tojson) \(.units)"' "$tmp/out.ndjson"

expect_output "a review is scored on its outcome and its review verdict" \
  "outcome done
review verdict fail" \
  jq -r 'select(.path == "/api/public/scores") | "\(.body.name) \(.body.value)"' "$tmp/review.ndjson"

expect_output "a review's trace is named for its PR" "review PR #34" \
  bash -c "$(declare -f spans); spans '$tmp/review.ndjson' | jq -r 'select(.spanId == \"0000000000000001\") | .name'"

# A scan has no ticket or PR, so no session, and is scored on its outcome only.
jq '.task = "architecture-scan" | .ticket = "" | .pr = "" | .round = ""' "$tmp/attrs.json" > "$tmp/scan-attrs.json"
"$payloads" "$tmp/run.json" "$tmp/scan-attrs.json" > "$tmp/scan.ndjson" 2> /dev/null
expect_output "a scan's trace is named for the task, tagged with it, and in no session" "architecture scan
architecture-scan" \
  bash -c "$(declare -f spans span attr); tmp='$tmp'; s=\"\$(spans '$tmp/scan.ndjson' | jq -c 'select(.spanId == \"0000000000000001\")')\"; jq -r .name <<< \"\$s\"; attr langfuse.trace.tags <<< \"\$s\"; attr langfuse.session.id <<< \"\$s\""
expect_output "a scan is scored on its outcome" "outcome done" \
  jq -r 'select(.path == "/api/public/scores") | "\(.body.name) \(.body.value)"' "$tmp/scan.ndjson"

# An explore run batches several tickets: no session, its tickets an attribute.
jq '.task = "explore" | .ticket = "" | .tickets = "5 6" | .pr = "" | .round = ""' "$tmp/attrs.json" > "$tmp/explore-attrs.json"
"$payloads" "$tmp/run.json" "$tmp/explore-attrs.json" > "$tmp/explore.ndjson" 2> /dev/null
expect_output "an explore trace is named for its batch, tagged with the task, in no session, with its tickets" "explore #5 #6
explore
5 6" \
  bash -c "$(declare -f spans span attr); tmp='$tmp'; s=\"\$(spans '$tmp/explore.ndjson' | jq -c 'select(.spanId == \"0000000000000001\")')\"; jq -r .name <<< \"\$s\"; attr langfuse.trace.tags <<< \"\$s\"; attr langfuse.session.id <<< \"\$s\"; attr langfuse.trace.metadata.tickets <<< \"\$s\""

# A decompose run is in its spec's session.
jq '.task = "decompose" | .ticket = "40" | .pr = "" | .round = ""' "$tmp/attrs.json" > "$tmp/decompose-attrs.json"
"$payloads" "$tmp/run.json" "$tmp/decompose-attrs.json" > "$tmp/decompose.ndjson" 2> /dev/null
expect_output "a decompose trace is named for its spec, tagged with the task, in the spec's session" "decompose #40
decompose
$(jq -r .repo "$tmp/attrs.json")#40" \
  bash -c "$(declare -f spans span attr); tmp='$tmp'; s=\"\$(spans '$tmp/decompose.ndjson' | jq -c 'select(.spanId == \"0000000000000001\")')\"; jq -r .name <<< \"\$s\"; attr langfuse.trace.tags <<< \"\$s\"; attr langfuse.session.id <<< \"\$s\""

# Cut short: a call with no result, and no result message.
jq '.[0:3]' "$tmp/run.json" > "$tmp/cut.json"
"$payloads" "$tmp/cut.json" "$tmp/attrs.json" > "$tmp/cut.ndjson" 2> /dev/null
expect_output "a call the run never answered ends where it began, as a warning" \
  "1795776102000000000 1795776102000000000 WARNING no result: the run ended first" \
  bash -c "$(declare -f spans attr); spans '$tmp/cut.ndjson' | jq -c 'select(.name == \"Bash\")' | { read -r s; echo \"\$(jq -r '.startTimeUnixNano + \" \" + .endTimeUnixNano' <<< \"\$s\") \$(attr langfuse.observation.level <<< \"\$s\") \$(attr langfuse.observation.status_message <<< \"\$s\")\"; }"

# Full content, but no single field over 400,000 characters, so every span
# fits a request.
# The big strings come from files: Linux caps one argument at 128 KiB, so
# `jq --arg` with 400,000 characters fails there (not on macOS).
head -c 400010 /dev/zero | tr '\0' 'x' > "$tmp/big.txt"
head -c 390000 "$tmp/big.txt" > "$tmp/big-390k.txt"
jq --rawfile big "$tmp/big.txt" '.[4].message.content[0].content = $big' "$tmp/run.json" > "$tmp/big.json"
"$payloads" "$tmp/big.json" "$tmp/attrs.json" > "$tmp/big.ndjson" 2> /dev/null
expect_output "a huge field is cut, and says how long it was" \
  "400048 … [cut by the factory: 400010 characters in all]" \
  bash -c "$(declare -f spans attr); spans '$tmp/big.ndjson' | jq -c 'select(.name == \"Bash\")' | attr langfuse.observation.output | jq -Rr '\"\(length) \(.[400000:])\"'"

# Twelve 390,000-character results: about 4.7 MB, over one request's budget.
jq -n --rawfile big "$tmp/big-390k.txt" '
  [ {type: "assistant", timestamp: "2026-11-27T10:41:41.000Z", parent_tool_use_id: null,
     message: {id: "msg_A", model: "m", usage: {}, content: [range(12) | {type: "tool_use", id: "t\(.)", name: "Read", input: {}}]}} ]
  + [ range(12) | {type: "user", timestamp: "2026-11-27T10:41:42.000Z", parent_tool_use_id: null,
       message: {content: [{type: "tool_result", tool_use_id: "t\(.)", content: $big}]}} ]' > "$tmp/many.json"
"$payloads" "$tmp/many.json" "$tmp/attrs.json" > "$tmp/many.ndjson" 2> /dev/null
expect_output "a large run is split across requests of at most 4 MB, losing no span" \
  "2 true 14 15" \
  jq -rs 'map(select(.path == "/api/public/otel/v1/traces")) | "\(length) \(all(.body | tojson | utf8bytelength <= 4000000)) \([.[].body.resourceSpans[].scopeSpans[].spans[]] | length) \(map(.units) | add)"' "$tmp/many.ndjson"

expect_status "a missing transcript is no trace" 1 "$payloads" "$tmp/absent.json" "$tmp/attrs.json"
echo '[{"type": "system", "subtype": "init"}]' > "$tmp/empty.json"
expect_status "a transcript with no turns is no trace" 1 "$payloads" "$tmp/empty.json" "$tmp/attrs.json"
jq '.task = "other"' "$tmp/attrs.json" > "$tmp/bad-task.json"
expect_status "an unknown task is refused" 2 "$payloads" "$tmp/run.json" "$tmp/bad-task.json"
jq '.outcome = "maybe"' "$tmp/attrs.json" > "$tmp/bad-outcome.json"
expect_status "an unknown outcome is refused" 2 "$payloads" "$tmp/run.json" "$tmp/bad-outcome.json"
jq '.run_id = "0"' "$tmp/attrs.json" > "$tmp/bad-run.json"
expect_status "a run id that can't make a trace id is refused" 2 "$payloads" "$tmp/run.json" "$tmp/bad-run.json"

finish
