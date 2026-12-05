#!/usr/bin/env bash
set -u
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/lib.sh"
chain="$here/../implementer/chain"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT

# A thin wrapper: the pick (src/implementer/pick-main.ts) and should-chain
# decide, tested there. This pins the wiring: the pick reads every open
# issue and PR, should-chain gets the route, the day's runs, the cap and the
# pick's next job, and only a yes dispatches the stub that started the run,
# on the default branch. A fake gh logs each call and answers the reads; a
# fake node stands in for the pick, logs what it read and prints $PICK.
mkdir "$tmp/bin"
cat > "$tmp/bin/gh" <<'SH'
#!/usr/bin/env bash
echo "gh $*" >> "$LOG"
case "$*" in
  *"/pulls?"*) echo '[[]]' ;;
  *"/issues?"*) echo '[[{"number": 5}]]' ;;
  *dispatches*) [ -z "${DISPATCH_FAILS:-}" ] || exit 1 ;;
esac
SH
cat > "$tmp/bin/node" <<'SH'
#!/usr/bin/env bash
echo "node $(basename "$1") $(basename "$2") <<< $(jq -c .)" >> "$LOG"
echo "$PICK"
SH
chmod +x "$tmp/bin/gh" "$tmp/bin/node"
# run <VAR=value...> <route>: the chain after a run that ended on <route>.
run() {
  : > "$tmp/log"
  env LOG="$tmp/log" PATH="$tmp/bin:$PATH" FACTORY_NODE="$tmp/bin/node" RUNNER_TEMP="$tmp" GH_REPO=o/r \
    RUNS_TODAY=1 DAILY_CAP=4 DEFAULT_BRANCH=main STUB_REF="o/r/.github/workflows/factory.yml@refs/heads/main" \
    "${@:1:$#-1}" "$chain" "${@: -1}"
}

expect_output "a done run with a ticket next chains, and says so" \
  "yes: #7 is the next the pick would build, finish or decompose; \`factory.yml\` dispatched on \`main\`" \
  run PICK='{"action":"build","ticket":7}' "done"
expect_output "the pick reads every open issue and PR; the dispatch goes to the stub, on the default branch" "$(printf '%s\n' \
  'gh api --paginate --slurp repos/o/r/pulls?state=open&per_page=100' \
  'gh api --paginate --slurp repos/o/r/issues?state=open&per_page=100' \
  'node pick-main.ts open-prs.json <<< [{"number":5}]' \
  'gh api -X POST repos/o/r/actions/workflows/factory.yml/dispatches -f ref=main')" cat "$tmp/log"
expect_output "a spec to decompose next counts as next" \
  "yes: #9 is the next the pick would build, finish or decompose; \`factory.yml\` dispatched on \`main\`" \
  run PICK='{"action":"decompose","spec":9}' needs-human
expect_output "nothing next doesn't chain" \
  "no: no buildable \`agent:ready\` ticket, or spec to finish or decompose, remains" \
  run PICK='{"action":"nothing","ready":[]}' "done"
expect_output "and dispatches nothing" "" grep dispatches "$tmp/log"
expect_output "a failed route doesn't chain" \
  "no: the agent did not end the run on purpose, in \`done\` or a hand-back to a human" run PICK='{"action":"build","ticket":7}' failed
expect_output "a refused dispatch says so" "no: the dispatch failed" \
  run PICK='{"action":"build","ticket":7}' DISPATCH_FAILS=1 "done"
expect_status "and fails" 1 run PICK='{"action":"build","ticket":7}' DISPATCH_FAILS=1 "done"

finish
