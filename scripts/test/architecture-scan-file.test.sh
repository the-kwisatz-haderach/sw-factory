#!/usr/bin/env bash
set -u
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/lib.sh"
file="$here/../architecture-scan/file"

# A fake gh first on the PATH. `label list` answers with LABELS (names, one
# per line); every other call is logged, `issue create` with its body file's
# content. FAIL_CREATE makes `issue create` fail.
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/bin"
cat > "$tmp/bin/gh" <<'SH'
#!/usr/bin/env bash
case "$1 $2" in
  "label list") jq -nc --arg names "$LABELS" '$names | split("\n") | map(select(. != "") | {name: .})' ;;
  "issue create")
    [ -z "${FAIL_CREATE:-}" ] || { echo "HTTP 502" >&2; exit 1; }
    args=("$@")
    for i in "${!args[@]}"; do
      if [ "${args[$i]}" = "--body-file" ]; then args[i+1]="<$(cat "${args[$((i + 1))]}")>"; fi
    done
    echo "gh ${args[*]}" >> "$LOG"
    echo "https://github.com/o/r/issues/99" ;;
  *) echo "gh $*" >> "$LOG" ;;
esac
SH
chmod +x "$tmp/bin/gh"

issue() { jq -nc --arg t "$1" --arg b "$2" '{title: $t, body: $b, labels: ["architecture-candidate", "agent:needs-human"]}'; }
jq -s . <(issue "Deepen A" "body a") <(issue "Deepen B" "body b") > "$tmp/two.json"
echo '[]' > "$tmp/none.json"

# run <planned file> [<VAR=value>...]: the script's stdout, exit status and
# what it asked gh to do.
run() {
  local planned="$1"; shift
  : > "$tmp/log"
  local out; out="$(env LOG="$tmp/log" PATH="$tmp/bin:$PATH" LABELS=$'agent:needs-human\narchitecture-candidate' "$@" \
    "$file" o/r "$planned" 2> /dev/null)"
  echo "exit $? $out"; cat "$tmp/log"
}

expect_output "files each planned issue, in order, with exactly the two labels, and prints the count only" \
"exit 0 Filed 2 architecture candidates.
gh issue create -R o/r --title Deepen A --body-file <body a> --label architecture-candidate --label agent:needs-human
gh issue create -R o/r --title Deepen B --body-file <body b> --label architecture-candidate --label agent:needs-human" \
  run "$tmp/two.json"
jq '.[:1]' "$tmp/two.json" > "$tmp/one.json"
expect_output "one issue: singular" "exit 0 Filed 1 architecture candidate." \
  bash -c "$(declare -f run); tmp='$tmp' file='$file'; run '$tmp/one.json' | head -n1"
expect_output "nothing planned: files nothing, touches no label, and says so" \
  "exit 0 No architecture candidate worth filing: 0 issues filed." run "$tmp/none.json"
expect_output "a missing architecture-candidate label is created before filing" \
  "gh label create architecture-candidate -R o/r --color 5319e7 --description Filed by the architecture scan: grill it, then add agent:ready" \
  bash -c "$(declare -f run); tmp='$tmp' file='$file'; run '$tmp/one.json' LABELS=agent:needs-human | sed -n 2p"

# Anything but the plan the entrypoint writes is refused before filing.
jq '.[1].labels += ["agent:ready"]' "$tmp/two.json" > "$tmp/ready.json"
expect_output "a planned issue with other labels: refused, nothing filed" "exit 2 " run "$tmp/ready.json"
echo '{"title": "x"}' > "$tmp/object.json"
expect_output "not a list: refused" "exit 2 " run "$tmp/object.json"
expect_output "no planned-issues file: refused" "exit 2 " run "$tmp/absent.json"
jq '.[0].title = ""' "$tmp/two.json" > "$tmp/untitled.json"
expect_output "an empty title: refused" "exit 2 " run "$tmp/untitled.json"

expect_output "a failed create fails the step" "exit 1 " run "$tmp/two.json" FAIL_CREATE=1
finish
