# Coding standards

Read during review. The mechanical rules (shebangs, usage headers, strict mode, test-file shape, skill names and invocation, markdown tables split by a blank line, factory names spelled outside the names registry `names.json`) are enforced by `scripts/check-conventions`; shellcheck and actionlint cover the rest of what a tool can see. This file holds the judgement calls.

## Scripts

- **Decide in a script, act in the workflow** (or in the entrypoint, for a task that has one). A script reads files or stdin and prints a decision; the workflow step makes the GitHub calls around it (`should-chain`, `read-outcome`, `board/plan`). A script that must call GitHub is a thin wrapper around one that doesn't (`board/sweep` around `board/plan`), so the logic stays testable without a network. A step's early exit on what it read from GitHub (a PR's state or head, a ticket's labels) is a decision too (`review/rework-skip`); only a check on the triggering event's own payload stays inline. `scripts/check-conventions` rejects a GitHub write in a script unless the script is on its `writes_by_design` list, with a reason; review judges whether the decision around a listed write sits in a script of its own.
- **Every script that decides something has a test** in `scripts/test/<name>.test.sh`, at the script's own interface. Expected values are literals worked out by hand, never recomputed the way the script computes them.
- **Agent output fails closed.** Anything an agent writes (the outcome file, the PR body, a review) is untrusted input: validate its shape, and route anything unexpected to a failed run or a hand-back, never to a push or a pass.
- **One source per contract.** A list or format that both a skill and a script rely on (`scripts/implementer/ticket-classes`) lives in one file, with a test that the skill's prose still matches it.

## TypeScript entrypoints

- **Act in the entrypoint; keep what the orchestrator alone sees in YAML.** A task with a `main.ts` under its source directory (ADR 0001) runs its in-run logic there: preparing the agent's inputs and running the session. Triggers, the gate, concurrency, the daily cap, job timeouts, `report-failure` and the writes with elevated permissions stay in the workflow (ADR 0001).
- **Sandcastle lives in `src/agent-session.ts` and nowhere else**, pinned to an exact version. Any other module that needs the agent session calls that module.
- **The sandbox gets the model token and nothing else** but `DOCKER_HOST`, a path, when the target opted in to Docker (ADR 0003). No GitHub token, no OIDC variable and no Langfuse key is passed into the sandbox's environment. A path the agent must not write is mounted read-only rather than ruled out by a prompt or a tool list.
- **Tests:** `node:test`, next to the module (`<name>.test.ts`), at the module's interface, with literal expected values, as for scripts. A module that only adapts a library (`agent-session.ts`) is proved by a live run and recorded in `docs/factory-design.md` §13, not mocked.
- **A local run is a dry run.** `--dry-run` may read GitHub under the owner's login but never writes to it.

## Workflows

- **Comments say why**: the constraint, the failure it prevents, or the spec section it implements. Every step in `implementer.yml` and `review.yml` is the model.
- **The agent step holds no token it could misuse.** No job-level `GH_TOKEN`; each bookkeeping step sets its own, and nothing is pushed until the agent's outcome has been checked. The sandboxed session makes it hold by construction: the agent sees no runner process (§13 item 18). Git in a step after the session treats the checkout as the agent's: don't let it recurse into submodules, whose config the agent wrote.

## Skills

- **The task contract is in the task skill**; factory skills carry method, not policy. A rule that must hold whatever skill runs (a Stop condition, a prohibition) goes in `skills/<task>/SKILL.md` or `system.md`.
- **Stop is always an outcome**, never a question: where a person would be asked, the skill ends in `needs-human` with a question and a recommended answer.

## Docs

- **The spec moves with the code.** A change to behaviour `docs/factory-design.md` describes updates it in the same commit; a §13 item a change answers gets its answer recorded there.
- **Public-repo rule:** a diff follows the rule in `CLAUDE.md`; a target repo's name, URL or code in it is a finding.
