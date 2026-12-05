#!/usr/bin/env bash
set -u
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/lib.sh"
names="$here/../names"

expect_output "prints the name at a key" "agent/issue-" "$names" branches.issue
expect_output "prints a spec's integration-branch prefix" "agent/spec-" "$names" branches.spec
expect_output "prints every name in a family, in the registry's order" \
  "$(printf 'agent/issue-\nagent/spec-')" "$names" branches
expect_output "prints a label's name, which the registry holds with its colour" "agent:needs-human" "$names" labels.needsHuman
expect_output "jq reads a family's entries whole, a label with its colour and description" \
  '{"name":"agent:spec","color":"006b75"}' \
  jq -nc -L "$here/.." 'include "names"; records_of("labels")[] | select(.name == "agent:spec") | {name, color}'
expect_status "a key the registry doesn't hold fails" 1 "$names" branches.fix
expect_status "so does a family it doesn't hold" 1 "$names" colours
expect_output "jq reads the same name through the module" '"agent/spec-"' \
  jq -n -L "$here/.." 'include "names"; name("branches.spec")'

finish
