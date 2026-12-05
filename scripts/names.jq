# The names registry (names.json at the repo root) for jq: the one place the
# factory's names are spelled. A name is addressed by `<family>.<key>`, as in
# `branches.issue`. Each family maps a key to its name, or to an object with a
# `name` (and whatever else that family records). A jq module, for a script's
# jq: `jq -L "$scripts" 'include "names"; …'`, or for another module:
# `include "names" {search: ".."};`, relative to the including module.

import "names" as $registry {search: ".."};

# entry_name: an entry's name, whether the entry is the name or holds one.
def entry_name: if type == "object" then .name else . end;

# family_entries($family): each `{key: "<family>.<key>", name}` of a family,
# of the registry given as input (so check-conventions can read another tree's).
def family_entries($family):
  (.[$family] // {}) | to_entries[] | {key: "\($family).\(.key)", name: (.value | entry_name)};

# family($family): every name in a family, in the registry's order.
def family($family): [$registry::registry[0] | family_entries($family) | .name];

# entries($family): every entry of a family as the registry holds it, in its
# order: a name, or an object with a `name`.
def entries($family): [$registry::registry[0][$family][]];

# name($key): the name at `<family>.<key>`; an error if there's none.
def name($key):
  ($key | split(".")) as [$family, $entry]
  | $registry::registry[0][$family][$entry]
  | if . == null then error("\($key) is not in the names registry") else entry_name end;
