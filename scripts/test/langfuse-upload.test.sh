#!/usr/bin/env bash
set -u
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/lib.sh"
upload="$here/../langfuse/upload"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
trace=000000000000000ab4dea1a500000001

# A stub curl: logs each call's URL and arguments, answers with the next
# status in STUB_STATUSES (000 is curl's "no connection") and STUB_BODY.
mkdir -p "$tmp/bin"
cat > "$tmp/bin/curl" <<'SH'
#!/usr/bin/env bash
out="" args="$*"
while [ $# -gt 0 ]; do
  case "$1" in
    -o) out="$2"; shift ;;
    -K) cat "$2" >> "$STUB_LOG.config" ;;
  esac
  url="$1"; shift
done
n="$(wc -l < "$STUB_LOG" 2>/dev/null || echo 0)"; n=$((n + 1))
echo "$url $args" >> "$STUB_LOG"
status="$(echo "$STUB_STATUSES" | cut -d' ' -f"$n")"
printf '%s' "${STUB_BODY:-{\}}" > "$out"
printf '%s' "${status:-200}"
[ "$status" != "000" ]
SH
chmod +x "$tmp/bin/curl"

echo '{"repo": "o/r", "task": "implementer", "ticket": "12", "pr": "", "run_id": "45984162213", "run_attempt": "1",
  "run_url": "u", "round": "0", "skills": [], "outcome": "done", "verdict": ""}' > "$tmp/attrs.json"
# Two turns and one tool call: the trace, four observations (the run, two
# turns, the call) and one score.
cat > "$tmp/run.json" <<'JSON'
[
  {"type": "assistant", "timestamp": "2026-11-27T10:41:41.133Z", "message": {"id": "msg_A", "content": [{"type": "tool_use", "id": "toolu_1", "name": "Bash", "input": {}}]}},
  {"type": "user", "timestamp": "2026-11-27T10:41:42.000Z", "message": {"content": [{"type": "tool_result", "tool_use_id": "toolu_1", "content": "ok"}]}},
  {"type": "assistant", "timestamp": "2026-11-27T10:41:43.000Z", "message": {"id": "msg_B", "content": [{"type": "text", "text": "Done."}]}}
]
JSON

# run <statuses> [<env>...]: the upload, with the stub and the keys set.
run() {
  local statuses="$1"; shift
  rm -f "$tmp/log" "$tmp/log.config"
  env PATH="$tmp/bin:$PATH" STUB_LOG="$tmp/log" STUB_STATUSES="$statuses" \
    LANGFUSE_PUBLIC_KEY=pk-lf-public LANGFUSE_SECRET_KEY=sk-lf-secret "$@" \
    "$upload" "$tmp/run.json" "$tmp/attrs.json"
}
calls() { cut -d' ' -f1 "$tmp/log" 2>/dev/null; }

expect_output "every request accepted: the units this run used" \
  "- **Langfuse:** 6 units (trace \`$trace\`, session \`o/r#12\`)" run "200 200"
expect_output "the trace goes to the EU cloud's OTLP endpoint, then the score" \
  "https://cloud.langfuse.com/api/public/otel/v1/traces
https://cloud.langfuse.com/api/public/scores" calls
expect_output "the secret key stays off the command line" "0" grep -c sk-lf-secret "$tmp/log"
expect_output "it goes in curl's config instead, for each request" '2' grep -c 'user = "pk-lf-public:sk-lf-secret"' "$tmp/log.config"

run "200 200" LANGFUSE_HOST=https://us.cloud.langfuse.com > /dev/null
expect_output "LANGFUSE_HOST picks another region" "https://us.cloud.langfuse.com/api/public/otel/v1/traces" \
  bash -c "cut -d' ' -f1 '$tmp/log' | head -1"

expect_output "a refused request loses its units, and says why" \
  "- **Langfuse:** 5 of 6 units recorded; HTTP 429 on /api/public/scores (trace \`$trace\`, session \`o/r#12\`)" \
  run "200 429"
expect_status "a refused request doesn't fail the job" 0 run "200 429"

expect_output "spans Langfuse rejects in a partial success are lost" \
  "- **Langfuse:** 4 of 6 units recorded; 2 spans rejected (trace \`$trace\`, session \`o/r#12\`)" \
  run "200 200" STUB_BODY='{"partialSuccess":{"rejectedSpans":"2"}}'

expect_output "Langfuse unreachable: the trace is lost, with no more tries" \
  "- **Langfuse:** 0 of 6 units recorded; Langfuse unreachable (trace \`$trace\`, session \`o/r#12\`)" \
  run "000 200"
expect_output "one call only" "1" bash -c "wc -l < '$tmp/log' | tr -d ' '"

expect_output "no keys: not traced, and nothing sent" \
  "- **Langfuse:** not traced (no \`LANGFUSE_PUBLIC_KEY\` and \`LANGFUSE_SECRET_KEY\` secrets)" \
  run "200 200" LANGFUSE_SECRET_KEY=
expect_output "nothing was sent" "" calls

expect_output "no transcript: not traced" "- **Langfuse:** not traced (no transcript)" \
  env PATH="$tmp/bin:$PATH" STUB_LOG="$tmp/log" LANGFUSE_PUBLIC_KEY=p LANGFUSE_SECRET_KEY=s \
  "$upload" "$tmp/absent.json" "$tmp/attrs.json"
expect_status "no transcript doesn't fail the job" 0 \
  env LANGFUSE_PUBLIC_KEY=p LANGFUSE_SECRET_KEY=s "$upload" "$tmp/absent.json" "$tmp/attrs.json"

echo '{"task": "other"}' > "$tmp/bad.json"
expect_output "attributes that can't make a trace: not traced" "- **Langfuse:** not traced (the trace could not be built)" \
  env LANGFUSE_PUBLIC_KEY=p LANGFUSE_SECRET_KEY=s "$upload" "$tmp/run.json" "$tmp/bad.json"

finish
