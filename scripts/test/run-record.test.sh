#!/usr/bin/env bash
set -u
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/lib.sh"
run_record="$here/../run-record"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT

# Each run starts from a clean environment holding only the facts given, in
# a workspace with an empty output directory and its own runner temp, and a
# `gh` that answers from the files in $tmp/gh (or fails without them).
work="$tmp/work"
mkdir -p "$tmp/bin"
cat > "$tmp/bin/gh" <<'SH'
#!/usr/bin/env bash
case "$*" in
  *"/events?"*) cat "$GH_FIXTURES/events.json" ;;
  *"/commits?"*) cat "$GH_FIXTURES/commits.json" ;;
  *"/statuses?"*) cat "$GH_FIXTURES/statuses.json" ;;
  *) exit 1 ;;
esac
SH
chmod +x "$tmp/bin/gh"
prepare() {
  rm -rf "$work"; mkdir -p "$work/.factory-out" "$work/temp"
  [ -z "${OUTCOME_JSON:-}" ] || printf '%s\n' "$OUTCOME_JSON" > "$work/.factory-out/outcome.json"
  [ -z "${FILED:-}" ] || printf '%s\n' "$FILED" > "$work/temp/filed.txt"
  [ -z "${APPLIED:-}" ] || printf '%s\n' "$APPLIED" > "$work/temp/applied.txt"
  [ -z "${HANDED_BACK:-}" ] || printf '%s\n' "$HANDED_BACK" > "$work/temp/handed-back.txt"
  [ -z "${DECOMPOSED:-}" ] || printf '%s\n' "$DECOMPOSED" > "$work/temp/decomposed.txt"
  [ -z "${LANGFUSE_LINE:-}" ] || printf '%s\n' "$LANGFUSE_LINE" > "$work/temp/run-record-langfuse.md"
  [ -z "${TRANSCRIPT:-}" ] || printf '%s\n' "$TRANSCRIPT" > "$work/temp/transcript.json"
}
again() {
  (cd "$work" && env -i PATH="$tmp/bin:$PATH" HOME="$HOME" GH_FIXTURES="$tmp/gh" RUNNER_TEMP="$work/temp" \
    OUT_DIR=.factory-out EXECUTION_FILE="$work/temp/transcript.json" "${FACTS[@]}" "$run_record" "$@")
}
record() { prepare; again "$@"; }
last_line() { "$@" | tail -n1; }
# The attributes the trace mode wrote, on one line.
attrs() { record trace "$1" > /dev/null; jq -c "${2:-.}" "$work/temp/trace-attrs.json"; }

artifact="- **Transcript:** [implementer-transcript-1](https://example.test/artifacts/9), kept 14 days; the factory's \`scripts/run-report owner/target 4242\` digests it"
implementer=(GH_REPO=owner/target GITHUB_RUN_ID=4242 GITHUB_RUN_ATTEMPT=1
  GITHUB_EVENT_NAME=issues 'GITHUB_TRIGGERING_ACTOR=alice'
  RUN_URL=https://example.test/owner/target/actions/runs/4242
  FACTORY_SHA=0123456789abcdef0123456789abcdef01234567 BASE_SHA=HEAD
  JOB_STATUS=success USAGE_LIMITED= TICKET=12 RUNS_TODAY=1 DAILY_CAP=4
  ARTIFACT_NAME=implementer-transcript-1 ARTIFACT_URL=https://example.test/artifacts/9)

FACTS=("${implementer[@]}" ROUTE=done PR_URL=https://example.test/owner/target/pull/13
  "CHAINED=yes; \`factory.yml\` dispatched on \`main\`")
OUTCOME_JSON='{"outcome": "done", "class": "bug-fix", "skills": []}'
LANGFUSE_LINE='- **Langfuse:** 9 units (trace `abc`, session `owner/target#12`)'
expect_output "implementer summary: a clean done" "$(cat <<EOF
### Implementer run

- **Ticket:** #12
- **PR:** https://example.test/owner/target/pull/13
- **Outcome:** \`done\`
- **Runs today:** 2 of 4, this one included
- **Chained:** yes; \`factory.yml\` dispatched on \`main\`
- **Turns, tokens and cost:** no transcript
- **Ticket class:** bug fix
- **Skills run** (as reported by the agent; no transcript): none
- **Unrelated issues noticed:** none
$artifact
- **Langfuse:** 9 units (trace \`abc\`, session \`owner/target#12\`)
EOF
)" record summary implementer

# A line of the summary, by its label.
line() { local label="$1"; shift; record "$@" | grep -F -- "- **$label:**"; }

FACTS=("${implementer[@]}" ROUTE=needs-human PR_NUMBER=13)
expect_output "implementer summary: the agent's needs-human" "- **Outcome:** \`needs-human\`" \
  line Outcome summary implementer
expect_output "implementer summary: a continued PR this run didn't update" \
  "- **PR:** #13 (continued; not updated by this run)" line PR summary implementer
FACTS=("${implementer[@]}" ROUTE=checks-changed)
expect_output "implementer summary: a branch that changes ## Checks" \
  "- **Outcome:** \`needs-human\`: the branch changes \`CLAUDE.md\`'s \`## Checks\` section" \
  line Outcome summary implementer
FACTS=("${implementer[@]}" ROUTE=merge-conflict)
expect_output "implementer summary: a finishing run whose merge of the default branch conflicted" \
  "- **Outcome:** \`needs-human\`: merging the default branch into the integration branch conflicts" \
  line Outcome summary implementer
FACTS=("${implementer[@]}" ROUTE=done JOB_STATUS=failure)
expect_output "implementer summary: a route, then a later step broke" \
  "- **Outcome:** \`failed\` (job failure, after route \`done\`)" line Outcome summary implementer
FACTS=("${implementer[@]}" ROUTE=needs-human ROUND=1)
expect_output "implementer summary: a rework round" \
  "- **Rework:** round 1, after a failed automated review" line Rework summary implementer

# A run that broke before its route: no outcome file, transcript, PR, chain
# or trace.
FACTS=("${implementer[@]}" JOB_STATUS=cancelled ARTIFACT_URL= RUNS_TODAY=)
OUTCOME_JSON='' LANGFUSE_LINE=''
expect_output "implementer summary: cancelled before a route" "$(cat <<EOF
### Implementer run

- **Ticket:** #12
- **PR:** none
- **Outcome:** \`failed\` (job cancelled)
- **Runs today:** 1 of 4, this one included
- **Chained:** no: the agent did not end the run on purpose, in \`done\` or a hand-back to a human, or broke after
- **Turns, tokens and cost:** no transcript
- **Skills run:** unknown (no transcript)
- **Transcript:** none (no execution file was uploaded)
- **Langfuse:** not traced (the trace step didn't finish)
EOF
)" record summary implementer
FACTS=("${implementer[@]}" USAGE_LIMITED=true JOB_STATUS=failure QUEUE_LABEL=agent:ready)
expect_output "implementer summary: the usage limit wins over the job's status" \
  "- **Outcome:** usage limit hit; \`agent:ready\` again for the next backstop" line Outcome summary implementer
FACTS=("${implementer[@]}" USAGE_LIMITED=true JOB_STATUS=failure QUEUE_LABEL=agent:spec)
expect_output "implementer summary: a usage-limited finishing run goes back to the label it was claimed from" \
  "- **Outcome:** usage limit hit; \`agent:spec\` again for the next backstop" line Outcome summary implementer

# Always exit 0: a missing fact reads as unknown, never a failed summary.
FACTS=()
expect_output "implementer summary: no facts at all" "$(cat <<EOF
### Implementer run

- **Ticket:** unknown
- **PR:** none
- **Outcome:** \`failed\` (job unknown)
- **Runs today:** 1 of unknown, this one included
- **Chained:** no: the agent did not end the run on purpose, in \`done\` or a hand-back to a human, or broke after
- **Turns, tokens and cost:** no transcript
- **Skills run:** unknown (no transcript)
- **Transcript:** none (no execution file was uploaded)
- **Langfuse:** not traced (the trace step didn't finish)
EOF
)" record summary implementer
FACTS=("${implementer[@]}" ROUTE=done RUNS_TODAY=two)
expect_output "implementer summary: an unreadable count of today's runs" \
  "- **Runs today:** unknown of 4, this one included" line "Runs today" summary implementer

review=(GH_REPO=owner/target GITHUB_RUN_ID=5151 GITHUB_RUN_ATTEMPT=2
  GITHUB_EVENT_NAME=workflow_dispatch 'GITHUB_TRIGGERING_ACTOR=github-actions[bot]'
  RUN_URL=https://example.test/owner/target/actions/runs/5151 ALLOWLIST=alice
  FACTORY_SHA=0123456789abcdef0123456789abcdef01234567 BASE_TIP=HEAD
  JOB_STATUS=success USAGE_LIMITED= TICKET=12 PR_NUMBER=13 HEAD_SHA=feedc0de
  ARTIFACT_NAME=review-transcript-2 ARTIFACT_URL=https://example.test/artifacts/7)
FACTS=("${review[@]}")
OUTCOME_JSON='{"outcome": "pass", "reason": "small and tested"}'
LANGFUSE_LINE='- **Langfuse:** not traced (no transcript)'
expect_output "review summary: a pass" "$(cat <<EOF
### Review run

- **Ticket:** #12
- **PR:** #13 at \`feedc0de\`
- **Outcome:** review verdict \`pass\`, which the post job sets as \`factory/review\` ("Passed: small and tested")
- **Turns, tokens and cost:** no transcript
- **Skills run:** unknown (no transcript)
- **Transcript:** [review-transcript-2](https://example.test/artifacts/7), kept 14 days; the factory's \`scripts/run-report owner/target 5151\` digests it
- **Langfuse:** not traced (no transcript)
EOF
)" record summary review
OUTCOME_JSON='{"outcome": "fail", "reason": "breaks the build"}'
expect_output "review summary: a fail" \
  "- **Outcome:** review verdict \`fail\`, which the post job sets as \`factory/review\` (\"Failed: breaks the build\")" \
  line Outcome summary review
OUTCOME_JSON='{"outcome": "maybe"}'
expect_output "review summary: an outcome file the post job would refuse" \
  "- **Outcome:** \`failed\`: no valid outcome file, so the post job fails the run" line Outcome summary review
OUTCOME_JSON=''
expect_output "review summary: no outcome file" \
  "- **Outcome:** \`failed\`: no valid outcome file, so the post job fails the run" line Outcome summary review
FACTS=("${review[@]}" JOB_STATUS=failure TICKET=)
OUTCOME_JSON='{"outcome": "pass"}'
expect_output "review summary: a broken job, whatever the file says" \
  "- **Outcome:** \`failed\` (job failure)" line Outcome summary review
expect_output "review summary: a PR with no ticket" "- **Ticket:** unknown" line Ticket summary review
FACTS=("${review[@]}" USAGE_LIMITED=true JOB_STATUS=failure)
expect_output "review summary: the usage limit" \
  "- **Outcome:** usage limit hit; \`factory/review\` set to \`error\`, not a verdict" line Outcome summary review

scan=(GH_REPO=owner/target GITHUB_RUN_ID=6161 GITHUB_RUN_ATTEMPT=1
  GITHUB_EVENT_NAME=schedule 'GITHUB_TRIGGERING_ACTOR=alice'
  RUN_URL=https://example.test/owner/target/actions/runs/6161
  FACTORY_SHA=0123456789abcdef0123456789abcdef01234567 SCAN_SHA=HEAD DEFAULT_BRANCH=main
  JOB_STATUS=success USAGE_LIMITED= FILE_OUTCOME=success
  ARTIFACT_NAME=architecture-scan-transcript-1 ARTIFACT_URL=)
FACTS=("${scan[@]}")
OUTCOME_JSON='' FILED='Filed 2 architecture candidates.' LANGFUSE_LINE=''
expect_output "scan summary: candidates filed" "$(cat <<EOF
### Architecture scan run

- **Scanned:** \`HEAD\` on main
- **Outcome:** Filed 2 architecture candidates.
- **Turns, tokens and cost:** no transcript
- **Skills run:** unknown (no transcript)
- **Transcript:** none (no execution file was uploaded)
- **Langfuse:** not traced (the trace step didn't finish)
EOF
)" record summary architecture-scan
FACTS=("${scan[@]}" JOB_STATUS=cancelled)
expect_output "scan summary: filed, then cancelled, still says what it filed" \
  "- **Outcome:** Filed 2 architecture candidates." line Outcome summary architecture-scan
FACTS=("${scan[@]}" JOB_STATUS=failure FILE_OUTCOME=skipped)
FILED=''
expect_output "scan summary: a broken scan" \
  "- **Outcome:** \`failed\` (job failure); nothing filed by this step" line Outcome summary architecture-scan
FACTS=("${scan[@]}" SCAN_SHA=)
expect_output "scan summary: a filing step that left no count" \
  "- **Outcome:** \`failed\` (job success); nothing filed by this step" line Outcome summary architecture-scan
expect_output "scan summary: an unrecorded commit" "- **Scanned:** \`unknown\` on main" line Scanned summary architecture-scan
FACTS=("${scan[@]}" USAGE_LIMITED=true JOB_STATUS=failure FILE_OUTCOME=skipped)
expect_output "scan summary: the usage limit" \
  "- **Outcome:** usage limit hit; nothing filed, the next scheduled scan is the retry" \
  line Outcome summary architecture-scan

explore=(GH_REPO=owner/target GITHUB_RUN_ID=7171 GITHUB_RUN_ATTEMPT=1
  GITHUB_EVENT_NAME=issues 'GITHUB_TRIGGERING_ACTOR=alice'
  RUN_URL=https://example.test/owner/target/actions/runs/7171
  FACTORY_SHA=0123456789abcdef0123456789abcdef01234567 EXPLORE_SHA=HEAD DEFAULT_BRANCH=main
  JOB_STATUS=success USAGE_LIMITED= APPLY_OUTCOME=success HAND_BACK_OUTCOME=skipped "TICKETS=5 6"
  ARTIFACT_NAME=explore-transcript-1 ARTIFACT_URL=)
FACTS=("${explore[@]}")
FILED='' APPLIED='Posted 2 findings: 1 to Ready, 1 to Needs human.'
expect_output "explore summary: findings posted" "$(cat <<EOF
### Explore run

- **Batch:** #5, #6
- **Explored:** \`HEAD\` on main
- **Outcome:** Posted 2 findings: 1 to Ready, 1 to Needs human.
- **Chained:** no: the run did not post its findings, or broke after
- **Turns, tokens and cost:** no transcript
- **Skills run:** unknown (no transcript)
- **Transcript:** none (no execution file was uploaded)
- **Langfuse:** not traced (the trace step didn't finish)
EOF
)" record summary explore
FACTS=("${explore[@]}" JOB_STATUS=cancelled)
expect_output "explore summary: posted, then cancelled, still says what it posted" \
  "- **Outcome:** Posted 2 findings: 1 to Ready, 1 to Needs human." line Outcome summary explore
APPLIED=''
FACTS=("${explore[@]}" JOB_STATUS=failure APPLY_OUTCOME=skipped)
expect_output "explore summary: a broken run" \
  "- **Outcome:** \`failed\` (job failure); report-failure moves each ticket still \`agent:in-progress\` to \`agent:failed\`" \
  line Outcome summary explore
FACTS=("${explore[@]}" USAGE_LIMITED=true JOB_STATUS=failure APPLY_OUTCOME=skipped)
expect_output "explore summary: the usage limit" \
  "- **Outcome:** usage limit hit; nothing posted, report-failure puts each ticket still \`agent:in-progress\` back in \`agent:explore\`" \
  line Outcome summary explore
FACTS=("${explore[@]}" TICKETS=)
expect_output "explore summary: an unrecorded batch" "- **Batch:** unknown" line Batch summary explore
# A run whose only work was handing back architecture candidates: no batch
# claimed, no session, so no transcript, but still a record.
candidates_only=("${explore[@]}" TICKETS= EXPLORE_SHA= APPLY_OUTCOME=skipped HAND_BACK_OUTCOME=success)
FACTS=("${candidates_only[@]}")
HANDED_BACK='Handed back 1 architecture candidate to Needs human.'
expect_output "explore summary: only architecture candidates handed back" "$(cat <<EOF
### Explore run

- **Batch:** none
- **Explored:** nothing (no ticket was Exploring)
- **Outcome:** nothing to explore; the architecture candidates were handed back
- **Hand-backs:** Handed back 1 architecture candidate to Needs human.
- **Chained:** no: the run did not post its findings, or broke after
- **Turns, tokens and cost:** no transcript
- **Skills run:** unknown (no transcript)
- **Transcript:** none (no execution file was uploaded)
- **Langfuse:** not traced (the trace step didn't finish)
EOF
)" record summary explore
FACTS=("${explore[@]}" HAND_BACK_OUTCOME=success)
APPLIED='Posted 2 findings: 1 to Ready, 1 to Needs human.'
expect_output "explore summary: a batch and hand-backs say both" \
  "- **Hand-backs:** Handed back 1 architecture candidate to Needs human." line Hand-backs summary explore
APPLIED='' HANDED_BACK=''
FACTS=("${candidates_only[@]}" HAND_BACK_OUTCOME=failure JOB_STATUS=failure)
expect_output "explore summary: a hand-back that broke, with no batch" \
  "- **Outcome:** \`failed\` (job failure) handing back the architecture candidates; no batch was claimed" \
  line Outcome summary explore
FACTS=("${explore[@]}" "CHAINED=yes: #7 wait in Exploring; \`factory.yml\` dispatched on \`main\`")
expect_output "explore summary: chained" "- **Chained:** yes: #7 wait in Exploring; \`factory.yml\` dispatched on \`main\`" line Chained summary explore

# The trace: its attributes (scripts/langfuse/payloads reads them), then the
# Langfuse line the summary prints. No keys here, so nothing is sent.
url=https://example.test/owner/target/actions/runs
OUTCOME_JSON='' FILED='' LANGFUSE_LINE=''
FACTS=("${implementer[@]}" ROUTE=done PR_URL=https://example.test/owner/target/pull/13)
TRANSCRIPT='[{"type": "assistant", "message": {"content": [{"type": "tool_use", "name": "Skill", "input": {"skill": "local-thing"}}]}}]'
expect_output "implementer trace: a clean done, its PR and the skills from the transcript" \
  '{"task":"implementer","repo":"owner/target","ticket":"12","tickets":"","pr":"13","run_id":"4242","run_attempt":"1","run_url":"'"$url"'/4242","user":"alice","round":"0","outcome":"done","verdict":"","skills":["`local-thing`: neither a target repo skill nor a factory skill"]}' \
  attrs implementer
TRANSCRIPT=''
expect_output "implementer trace: the Langfuse line, for the summary" \
  '- **Langfuse:** not traced (no `LANGFUSE_PUBLIC_KEY` and `LANGFUSE_SECRET_KEY` secrets)' \
  sh -c 'cat "$1"' _ "$work/temp/run-record-langfuse.md"
expect_output "implementer trace: the summary prints that line" \
  '- **Langfuse:** not traced (no `LANGFUSE_PUBLIC_KEY` and `LANGFUSE_SECRET_KEY` secrets)' \
  last_line again summary implementer
FACTS=("${implementer[@]}" ROUTE=checks-changed PR_NUMBER=13 ROUND=2)
expect_output "implementer trace: a continued PR in a rework round, scored needs-human" \
  '{"task":"implementer","repo":"owner/target","ticket":"12","tickets":"","pr":"13","run_id":"4242","run_attempt":"1","run_url":"'"$url"'/4242","user":"alice","round":"2","outcome":"needs-human","verdict":"","skills":[]}' \
  attrs implementer
FACTS=("${implementer[@]}" ROUTE=merge-conflict)
expect_output "implementer trace: a finishing run's merge conflict is needs-human" '"needs-human"' \
  attrs implementer .outcome
# A route registered after run-record was written, which it doesn't score,
# fails closed: a copy of the factory whose registry holds one more.
mkdir -p "$tmp/unscored"
cp -R "$here/.." "$tmp/unscored/scripts"
jq '.routes.parked = "parked"' "$here/../../names.json" > "$tmp/unscored/names.json"
FACTS=("${implementer[@]}" ROUTE=parked)
run_record="$tmp/unscored/scripts/run-record" \
  expect_output "implementer trace: a route run-record doesn't score is failed, not accepted" '"failed"' \
  attrs implementer .outcome
FACTS=("${implementer[@]}" JOB_STATUS=cancelled)
expect_output "implementer trace: a broken run, no PR" \
  '{"task":"implementer","repo":"owner/target","ticket":"12","tickets":"","pr":"","run_id":"4242","run_attempt":"1","run_url":"'"$url"'/4242","user":"alice","round":"0","outcome":"failed","verdict":"","skills":[]}' \
  attrs implementer
FACTS=("${implementer[@]}" USAGE_LIMITED=true JOB_STATUS=failure)
expect_output "implementer trace: the usage limit" '"usage-limited"' \
  attrs implementer .outcome

# Review's round: the failed reviews since the owner last added agent:ready.
mkdir -p "$tmp/gh"
cat > "$tmp/gh/events.json" <<'JSON'
[[{"event": "labeled", "label": {"name": "agent:ready"}, "actor": {"login": "alice"}, "created_at": "2026-11-01T00:00:00Z"}]]
JSON
echo '[[{"sha": "c1"}]]' > "$tmp/gh/commits.json"
cat > "$tmp/gh/statuses.json" <<'JSON'
[[{"context": "factory/review", "state": "failure", "created_at": "2026-10-30T00:00:00Z"},
  {"context": "factory/review", "state": "failure", "created_at": "2026-11-02T00:00:00Z"}]]
JSON
FACTS=("${review[@]}")
OUTCOME_JSON='{"outcome": "fail", "reason": "breaks the build"}'
expect_output "review trace: a fail verdict, in round 1" \
  '{"task":"review","repo":"owner/target","ticket":"12","tickets":"","pr":"13","run_id":"5151","run_attempt":"2","run_url":"'"$url"'/5151","user":"github-actions[bot]","round":"1","outcome":"done","verdict":"fail","skills":[]}' \
  attrs review
OUTCOME_JSON='{"outcome": "pass"}'
expect_output "review trace: a pass" '"done pass"' attrs review '"\(.outcome) \(.verdict)"'
rm "$tmp/gh/statuses.json"
expect_output "review trace: an unreadable history leaves the round out" '""' \
  attrs review .round
FACTS=("${review[@]}" TICKET=)
expect_output "review trace: no ticket, no round" '{"ticket":"","round":""}' \
  attrs review '{ticket, round}'
OUTCOME_JSON='{"outcome": "maybe"}'
FACTS=("${review[@]}" TICKET=)
expect_output "review trace: an outcome file the post job would refuse is failed" '"failed "' \
  attrs review '"\(.outcome) \(.verdict)"'
FACTS=("${review[@]}" TICKET= USAGE_LIMITED=true JOB_STATUS=failure)
OUTCOME_JSON='{"outcome": "pass"}'
expect_output "review trace: the usage limit has no verdict" '"usage-limited "' \
  attrs review '"\(.outcome) \(.verdict)"'

OUTCOME_JSON='' FILED='Filed 1 architecture candidate.'
FACTS=("${scan[@]}")
expect_output "scan trace: filed is done, with no ticket, PR or round" \
  '{"task":"architecture-scan","repo":"owner/target","ticket":"","tickets":"","pr":"","run_id":"6161","run_attempt":"1","run_url":"'"$url"'/6161","user":"","round":"","outcome":"done","verdict":"","skills":[]}' \
  attrs architecture-scan
FACTS=("${scan[@]}" JOB_STATUS=cancelled)
expect_output "scan trace: filed, then cancelled, is done: the candidates are filed" '"done"' \
  attrs architecture-scan .outcome
FILED=''
FACTS=("${scan[@]}" JOB_STATUS=failure FILE_OUTCOME=skipped)
expect_output "scan trace: a broken scan" '"failed"' attrs architecture-scan .outcome
# GitHub puts a scheduled run down to whoever last edited the cron, so only a
# run someone started has a user.
FACTS=("${scan[@]}" GITHUB_EVENT_NAME=workflow_dispatch)
expect_output "scan trace: a run by hand has its user" '"alice"' attrs architecture-scan .user

APPLIED='Posted 2 findings: 1 to Ready, 1 to Needs human.'
FACTS=("${explore[@]}")
expect_output "explore trace: posted is done, in no session, with the batch's tickets" \
  '{"task":"explore","repo":"owner/target","ticket":"","tickets":"5 6","pr":"","run_id":"7171","run_attempt":"1","run_url":"'"$url"'/7171","user":"alice","round":"","outcome":"done","verdict":"","skills":[]}' \
  attrs explore
APPLIED=''
FACTS=("${explore[@]}" JOB_STATUS=failure APPLY_OUTCOME=skipped)
expect_output "explore trace: a broken run" '"failed"' attrs explore .outcome

HANDED_BACK='Handed back 1 architecture candidate to Needs human.'
FACTS=("${candidates_only[@]}")
expect_output "explore trace: only hand-backs is done, with no tickets" '{"outcome":"done","tickets":""}' \
  attrs explore '{outcome, tickets}'
HANDED_BACK=''

# Decompose: what its filing step wrote, in a file of its own.
decompose=(GH_REPO=owner/target GITHUB_RUN_ID=8181 GITHUB_RUN_ATTEMPT=1
  GITHUB_EVENT_NAME=issues 'GITHUB_TRIGGERING_ACTOR=alice'
  RUN_URL=https://example.test/owner/target/actions/runs/8181
  FACTORY_SHA=0123456789abcdef0123456789abcdef01234567 DECOMPOSE_SHA=HEAD DEFAULT_BRANCH=main
  JOB_STATUS=success USAGE_LIMITED= FILE_OUTCOME=success SPEC=40 RUNS_TODAY=1 DAILY_CAP=4
  ARTIFACT_NAME=decompose-transcript-1 ARTIFACT_URL=)
FACTS=("${decompose[@]}" "CHAINED=yes: #41 is the next the pick would build, finish or decompose; \`factory.yml\` dispatched on \`main\`")
DECOMPOSED='Filed 3 sub-tickets of #40: #41, #42, #43.'
expect_output "decompose summary: sub-tickets filed" "$(cat <<EOF
### Decompose run

- **Spec:** #40
- **Decomposed:** \`HEAD\` on main
- **Outcome:** Filed 3 sub-tickets of #40: #41, #42, #43.
- **Runs today:** 2 of 4, this one included
- **Chained:** yes: #41 is the next the pick would build, finish or decompose; \`factory.yml\` dispatched on \`main\`
- **Turns, tokens and cost:** no transcript
- **Skills run:** unknown (no transcript)
- **Transcript:** none (no execution file was uploaded)
- **Langfuse:** not traced (the trace step didn't finish)
EOF
)" record summary decompose
FACTS=("${decompose[@]}" JOB_STATUS=cancelled)
expect_output "decompose summary: filed, then cancelled, still says what it filed" \
  "- **Outcome:** Filed 3 sub-tickets of #40: #41, #42, #43." line Outcome summary decompose
DECOMPOSED='Handed spec #40 back to Needs human; filed nothing.'
FACTS=("${decompose[@]}")
expect_output "decompose summary: a hand-back" \
  "- **Outcome:** Handed spec #40 back to Needs human; filed nothing." line Outcome summary decompose
DECOMPOSED=''
FACTS=("${decompose[@]}" JOB_STATUS=failure FILE_OUTCOME=failure)
expect_output "decompose summary: a broken run" \
  "- **Outcome:** \`failed\` (job failure); report-decompose-failure moves the spec to \`agent:failed\`" \
  line Outcome summary decompose
FACTS=("${decompose[@]}" USAGE_LIMITED=true JOB_STATUS=failure FILE_OUTCOME=skipped)
expect_output "decompose summary: the usage limit" \
  "- **Outcome:** usage limit hit; nothing filed, report-decompose-failure puts the spec back in \`agent:spec\`" \
  line Outcome summary decompose
FACTS=("${decompose[@]}" SPEC=)
expect_output "decompose summary: an unrecorded spec" "- **Spec:** unknown" line Spec summary decompose

DECOMPOSED='Filed 3 sub-tickets of #40: #41, #42, #43.'
FACTS=("${decompose[@]}")
expect_output "decompose trace: filed is done, in the spec's session" \
  '{"task":"decompose","repo":"owner/target","ticket":"40","tickets":"","pr":"","run_id":"8181","run_attempt":"1","run_url":"'"$url"'/8181","user":"alice","round":"","outcome":"done","verdict":"","skills":[]}' \
  attrs decompose
DECOMPOSED='Handed spec #40 back to Needs human; filed nothing.'
expect_output "decompose trace: a hand-back is needs-human" '"needs-human"' attrs decompose .outcome
# The route is scripts/decompose/route's: a line the filing never writes fails closed.
DECOMPOSED='Did something else.'
expect_output "decompose trace: a summary line the filing never writes is failed" '"failed"' attrs decompose .outcome
DECOMPOSED=''
FACTS=("${decompose[@]}" JOB_STATUS=failure FILE_OUTCOME=skipped)
expect_output "decompose trace: a broken run" '"failed"' attrs decompose .outcome

expect_status "an unknown task is refused" 2 record summary other
expect_status "an unknown mode is refused" 2 record report implementer

finish
