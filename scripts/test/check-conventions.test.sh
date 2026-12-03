#!/usr/bin/env bash
set -u
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/lib.sh"
check="$here/../check-conventions"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT

# script <path> <content>: an executable file under the fixture root.
script() { mkdir -p "$(dirname "$tmp/$1")"; printf '%s\n' "$2" > "$tmp/$1"; chmod +x "$tmp/$1"; }
good_script='#!/usr/bin/env bash
# Usage: tool <arg>
set -euo pipefail
echo hi'
good_test='#!/usr/bin/env bash
. "$here/lib.sh"
finish'
script scripts/task/tool "$good_script"
script scripts/test/tool.test.sh "$good_test"
printf 'data\n' > "$tmp/scripts/task/table"
expect_status "a tree that follows the conventions passes" 0 "$check" "$tmp"

script scripts/task/no-usage '#!/usr/bin/env bash
set -euo pipefail'
expect_output "a script without a usage header is named" \
  "scripts/task/no-usage: no '# Usage:' line in its header" "$check" "$tmp"
rm "$tmp/scripts/task/no-usage"

script scripts/task/lax '#!/usr/bin/env bash
# Usage: lax
set -e'
expect_output "a script without strict mode is named" \
  "scripts/task/lax: no 'set -euo pipefail'" "$check" "$tmp"
rm "$tmp/scripts/task/lax"

script scripts/task/inert "$good_script"; chmod -x "$tmp/scripts/task/inert"
expect_output "a script that isn't executable is named" \
  "scripts/task/inert: has a shebang but isn't executable" "$check" "$tmp"
rm "$tmp/scripts/task/inert"

chmod +x "$tmp/scripts/task/table"
expect_output "an executable data file is named" \
  "scripts/task/table: executable but has no shebang" "$check" "$tmp"
chmod -x "$tmp/scripts/task/table"

script scripts/test/quiet.test.sh "$good_test"; chmod -x "$tmp/scripts/test/quiet.test.sh"
expect_output "a test file that isn't executable is named" \
  "scripts/test/quiet.test.sh: has a shebang but isn't executable" "$check" "$tmp"
rm "$tmp/scripts/test/quiet.test.sh"

script scripts/test/bare.test.sh '#!/usr/bin/env bash
echo ok'
expect_output "a test file that skips lib.sh and finish is named" \
  "$(printf '%s\n' "scripts/test/bare.test.sh: doesn't source lib.sh" "scripts/test/bare.test.sh: doesn't end with 'finish'")" \
  "$check" "$tmp"
expect_status "any violation fails" 1 "$check" "$tmp"
rm "$tmp/scripts/test/bare.test.sh"

# skill <name> <frontmatter>: skills/<name>/SKILL.md under the fixture root.
skill() { mkdir -p "$tmp/skills/$1"; printf -- '---\n%s\n---\n\n# Body\n' "$2" > "$tmp/skills/$1/SKILL.md"; }
skill task 'name: task
description: A task skill.
disable-model-invocation: true'
skill vendored 'name: vendored
description: A vendored factory skill.'
printf 'upstream\n' > "$tmp/skills/vendored/UPSTREAM.md"
expect_status "a task skill and a vendored skill that follow the conventions pass" 0 "$check" "$tmp"

skill misnamed 'name: other
description: A skill.
disable-model-invocation: true'
expect_output "a skill whose name isn't its directory is named" \
  "skills/misnamed/SKILL.md: name isn't 'misnamed'" "$check" "$tmp"
rm -r "$tmp/skills/misnamed"

skill invocable 'name: invocable
description: A factory-owned skill the model could call.'
expect_output "a factory-owned skill that the model can invoke is named" \
  "skills/invocable/SKILL.md: factory-owned (no UPSTREAM.md) but lacks 'disable-model-invocation: true'" \
  "$check" "$tmp"
rm -r "$tmp/skills/invocable"


# markdown <path> <content>: a markdown file under the fixture root.
markdown() { mkdir -p "$(dirname "$tmp/$1")"; printf '%s\n' "$2" > "$tmp/$1"; }
markdown docs/tables.md '# Two tables

| a | b |
| --- | --- |
| 1 | 2 |

Text between.

| c |
|:-:|
| 3 |

```
| not | a table |

| still | in the fence |
```'
markdown README.md '| x |
|---|
| 1 |'
expect_status "separate tables, and table rows in a code fence, pass" 0 "$check" "$tmp"

markdown docs/split.md '| item | note |
| --- | --- |
| 1 | one |

| 2 | two |
| 3 | three |'
expect_output "a blank line that splits a table is named" \
  "docs/split.md:5: table row after a blank line with no header separator under it: a blank line splits the table" \
  "$check" "$tmp"
rm "$tmp/docs/split.md"

markdown skills/task/REF.md '| a |
|---|

| b |'
expect_output "a split table at the end of a skill file is named" \
  "skills/task/REF.md:4: table row after a blank line with no header separator under it: a blank line splits the table" \
  "$check" "$tmp"
rm "$tmp/skills/task/REF.md"

finish
