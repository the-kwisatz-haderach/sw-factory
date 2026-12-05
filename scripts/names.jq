# The names registry (names.json at the repo root) for jq: the one place the
# factory's names are spelled. A name is addressed by `<family>.<key>`, as in
# `branches.issue`. Each family maps a key to its name, or to an object with a
# `name` (and whatever else that family records). A jq module, for a script's
# jq: `jq -L "$here/.." 'include "names"; …'` from a script in a directory
# under scripts/, or for another module: `include "names" {search: ".."};`,
# relative to the including module.

import "names" as $registry {search: ".."};

# entry_name: an entry's name, whether the entry is the name or holds one.
def entry_name: if type == "object" then .name else . end;

# keyed_names($family): each `{key: "<family>.<key>", name}` of a family, of
# the registry given as input (so check-conventions can read another tree's).
def keyed_names($family):
  (.[$family] // {}) | to_entries[] | {key: "\($family).\(.key)", name: (.value | entry_name)};

# names_of($family): every name in a family, in the registry's order.
def names_of($family): [$registry::registry[0] | keyed_names($family) | .name];

# records_of($family): every entry of a family whole, in the registry's
# order: a name, or an object holding its `name` (a label's colour and
# description too).
def records_of($family): [$registry::registry[0][$family][]];

# name($key): the name at `<family>.<key>`; an error if there's none.
def name($key):
  ($key | split(".")) as [$family, $entry]
  | $registry::registry[0][$family][$entry]
  | if . == null then error("\($key) is not in the names registry") else entry_name end;
