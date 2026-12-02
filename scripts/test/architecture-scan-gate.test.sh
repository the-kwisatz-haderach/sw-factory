#!/usr/bin/env bash
set -u
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/lib.sh"
gate="$here/../architecture-scan/gate"

# A fake gh first on the PATH: `gh issue list` answers from ISSUES (every
# issue of the repo, {number, state, labels: [names]}), honouring --state
# (open by default, as gh's is) and --label, as GitHub would. FAIL makes it fail.
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/bin"
cat > "$tmp/bin/gh" <<'SH'
#!/usr/bin/env bash
[ -z "${FAIL:-}" ] || { echo "HTTP 502" >&2; exit 1; }
[ "$1 $2" = "issue list" ] || { echo "unexpected: gh $*" >&2; exit 1; }
shift 2
state=open label="" repo=""
while [ $# -gt 0 ]; do
  case "$1" in
    --state|-s) state="$2"; shift 2 ;;
    --label|-l) label="$2"; shift 2 ;;
    -R|--repo) repo="$2"; shift 2 ;;
    --limit|-L|--json) shift 2 ;;
    *) echo "unexpected flag: $1" >&2; exit 1 ;;
  esac
done
[ "$repo" = "o/r" ] || { echo "wrong repo: $repo" >&2; exit 1; }
jq -c --arg state "$state" --arg want "$label" \
  '[.[] | select($state == "all" or .state == $state) | select($want == "" or (.labels | index($want))) | {number}]' \
  <<< "$ISSUES"
SH
chmod +x "$tmp/bin/gh"

# decide <issues JSON> <field>: that field of the gate's decision.
decide() { ISSUES="$1" PATH="$tmp/bin:$PATH" "$gate" o/r | jq -r ".$2"; }

expect_output "an open candidate: skips" "skip" \
  decide '[{"number": 7, "state": "open", "labels": ["architecture-candidate", "agent:needs-human"]}]' action
expect_output "the reason names the open candidate" "#7 is an open architecture candidate." \
  decide '[{"number": 7, "state": "open", "labels": ["architecture-candidate", "agent:needs-human"]}]' reason
expect_output "no candidate open: proceeds" "proceed" \
  decide '[{"number": 3, "state": "closed", "labels": ["architecture-candidate"]},
           {"number": 4, "state": "open", "labels": ["agent:needs-human"]}]' action
expect_output "no issue at all: proceeds" "proceed" decide '[]' action
for state in agent:ready agent:in-progress agent:in-review agent:failed; do
  expect_output "a candidate in $state: skips" "skip" \
    decide "[{\"number\": 9, \"state\": \"open\", \"labels\": [\"architecture-candidate\", \"$state\"]}]" action
done
expect_output "a candidate labelled by hand, with no agent: label: skips" "skip" \
  decide '[{"number": 9, "state": "open", "labels": ["architecture-candidate"]}]' action

# Fails closed: a gate that can't read the issues mustn't scan.
expect_status "gh failing fails the gate" 1 env FAIL=1 ISSUES='[]' PATH="$tmp/bin:$PATH" "$gate" o/r
expect_status "no repo fails the gate" 1 env ISSUES='[]' PATH="$tmp/bin:$PATH" "$gate"
finish
