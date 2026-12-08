#!/usr/bin/env bash
# Each task's run ends in one `run-record` call to trace it and one to write
# its job summary. run-record reads its facts from the environment and reads
# a missing one as `unknown` rather than fail, so a fact a workflow forgot to
# pass would only show as a wrong record. This checks every fact run-record's
# usage header lists for a mode and task is set where that step can read it:
# in the step's, the job's or the workflow's env, written to $GITHUB_ENV by an earlier step
# or the task's entrypoint, or set by Actions itself.
set -u
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/lib.sh"
root="$here/../.."
run_record="$root/scripts/run-record"

job() { awk -v key="  $2:" '/^  [a-z-]+:$/ { in_job = ($0 == key) } in_job' "$root/.github/workflows/$1"; }
# step <job-text> <name>: the step's lines, from its name to the next step.
step() { awk -v key="      - name: $2" '$0 == key { on = 1; print; next } /^      - name: / { on = 0 } on' <<< "$1"; }
# workflow_env <file>: the workflow-level `env:` block, which every job reads.
workflow_env() { awk '/^[a-z]/ { on = ($0 == "env:") } on' "$root/.github/workflows/$1"; }
facts() { sed -n "s/^#   $1 $2: //p" "$run_record" | tr ' ' '\n'; }

# available <workflow-env> <job-text> <step-text> <entrypoint> <var>: where
# the step reads it.
available() {
  local workflow="$1" job="$2" step="$3" entrypoint="$4" var="$5"
  case "$var" in GITHUB_*|RUNNER_TEMP) return 0 ;; esac
  grep -qE "^          $var:" <<< "$step" \
    || grep -qE "^      $var:" <<< "$job" \
    || grep -qE "^  $var:" <<< "$workflow" \
    || grep -qF "echo \"$var=" <<< "$job" \
    || { [ -f "$entrypoint" ] && grep -qF "\`$var=" "$entrypoint"; }
}

check() {
  local file="$1" job_name="$2" task="$3" job_text trace summary var missing
  job_text="$(job "$file" "$job_name")"
  trace="$(step "$job_text" "Trace the run in Langfuse")"
  summary="$(step "$job_text" "Write the job summary")"

  expect_output "$task: the trace step makes one call" \
    "        run: '\"\$FACTORY/scripts/run-record\" trace $task'" grep -E '^        run:' <<< "$trace"
  expect_output "$task: the summary step makes one call" \
    "        run: '\"\$FACTORY/scripts/run-record\" summary $task >> \"\$GITHUB_STEP_SUMMARY\"'" \
    grep -E '^        run:' <<< "$summary"
  expect_output "$task: the trace step is best-effort, with the Langfuse keys" \
    "$(printf '%s\n' "        continue-on-error: true" "        timeout-minutes: 2" \
      "          LANGFUSE_PUBLIC_KEY: \${{ secrets.LANGFUSE_PUBLIC_KEY }}" \
      "          LANGFUSE_SECRET_KEY: \${{ secrets.LANGFUSE_SECRET_KEY }}")" \
    grep -E '^        (continue-on-error|timeout-minutes):|^          LANGFUSE_' <<< "$trace"
  expect_status "$task: only the trace step holds the Langfuse keys" 1 \
    grep -q LANGFUSE_ <<< "$(grep -v '^          LANGFUSE_' <<< "$job_text")"

  for mode in trace summary; do
    missing=""
    [ "$mode" = trace ] && text="$trace" || text="$summary"
    while IFS= read -r var; do
      available "$(workflow_env "$file")" "$job_text" "$text" "$root/src/$task/main.ts" "$var" || missing="$missing $var"
    done < <(facts "$mode" "$task")
    expect_output "$task: the $mode step can read every fact run-record lists for it" "" echo "${missing# }"
    expect_status "$task: run-record lists the $mode facts" 0 test -n "$(facts "$mode" "$task")"
  done
}

check implementer.yml implement implementer
check review.yml review review
check architecture-scan.yml scan architecture-scan
check explore.yml explore explore
check implementer.yml decompose decompose

# The scan's Outcome line is what its filing step wrote, in a file of its own.
expect_status "the scan's filing step writes the file run-record reads" 0 \
  grep -qF 'tee "$RUNNER_TEMP/filed.txt"' <<< "$(step "$(job architecture-scan.yml scan)" "File the architecture candidates")"
expect_status "run-record reads that file" 0 grep -qx 'filed="$temp/filed.txt"' "$run_record"
# Explore's, what its posting step wrote.
expect_status "explore's posting step writes the file run-record reads" 0 \
  grep -qF 'tee "$RUNNER_TEMP/applied.txt"' <<< "$(step "$(job explore.yml explore)" "Post the findings")"
expect_status "run-record reads that file" 0 grep -qx 'applied="$temp/applied.txt"' "$run_record"
# And what its hand-back step wrote, so a run that only handed back
# architecture candidates is recorded too.
expect_status "explore's hand-back step writes the file run-record reads" 0 \
  grep -qF 'tee "$RUNNER_TEMP/handed-back.txt"' <<< "$(step "$(job explore.yml explore)" "Hand back architecture candidates")"
expect_status "run-record reads that file" 0 grep -qx 'handed_back="$temp/handed-back.txt"' "$run_record"
expect_status "explore traces a run that only handed back candidates" 0 \
  grep -qF "steps.hand-back.outcome != 'skipped'" <<< "$(step "$(job explore.yml explore)" "Trace the run in Langfuse")"
expect_status "and writes its job summary" 0 \
  grep -qF "env.CANDIDATES != ''" <<< "$(step "$(job explore.yml explore)" "Write the job summary")"
# Decompose's, what its filing step wrote last.
expect_status "decompose's filing step writes the file run-record reads" 0 \
  grep -qF '> "$RUNNER_TEMP/decomposed.txt"' <<< "$(step "$(job implementer.yml decompose)" "File the sub-tickets")"
expect_status "run-record reads that file" 0 grep -qx 'decomposed="$temp/decomposed.txt"' "$run_record"

finish
