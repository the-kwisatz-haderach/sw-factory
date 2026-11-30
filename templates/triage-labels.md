# Triage Labels

The skills speak in terms of five canonical triage roles. This file maps those roles to the labels of the factory (sw-factory), which this repo is opted in to: its `agent:` labels drive the factory's runs.

| Label in mattpocock/skills | Label in our tracker | Meaning                                  |
| -------------------------- | -------------------- | ---------------------------------------- |
| `needs-triage`             | _(no `agent:` label)_ | Maintainer needs to evaluate this issue  |
| `needs-info`               | `agent:needs-human`  | Waiting on reporter for more information |
| `ready-for-agent`          | `agent:ready`        | Fully specified, ready for an AFK agent  |
| `ready-for-human`          | `agent:needs-human`  | Requires human implementation            |
| `wontfix`                  | _(close the issue as "not planned"; no label)_ | Will not be actioned |

When a skill mentions a role (e.g. "apply the AFK-ready triage label"), use the corresponding label string from this table. A ticket carries one `agent:` label at a time: swap out the old one when you add another.

Adding `agent:ready` starts the factory's implementer on the ticket when an allowlisted person adds it.
