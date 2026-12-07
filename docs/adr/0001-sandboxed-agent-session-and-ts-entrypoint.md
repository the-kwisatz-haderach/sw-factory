---
status: accepted
---
# Run the agent session in a Sandcastle sandbox, driven by a TypeScript entrypoint

Each task's agent session runs inside a `bwrap()` sandbox (via `@ai-hero/sandcastle`) on the GitHub-hosted runner. The sandbox holds only the model token, and the in-run task logic moves out of workflow YAML into one TypeScript entrypoint per task. GitHub Actions stays the orchestrator. We want two things: an agent that cannot reach the runner's credentials (the OIDC request variables, from which a `claude[bot]` token can be minted), and task logic that can run and be tested outside Actions, including dry runs on the owner's machine.

The first want is not hypothetical. Under `claude-code-action`, the agent session can read the job's OIDC credentials from a process above it in the runner, and the action's subprocess scrub doesn't stop it ([#42](https://github.com/the-kwisatz-haderach/sw-factory/issues/42), §13 item 18). So the sandbox must keep the runner's processes out of the agent's view, not only clear the agent's environment.

## Considered options

- **Keep `claude-code-action`.** Rejected: once a sandbox runs the agent, the action has no job left. The host already mints the `claude[bot]` token itself (`scripts/implementer/claude-app-token`), and the action's actor check only got in the way of chaining.
- **`docker()` instead of `bwrap()`.** Rejected for now. The agent runs the target repo's `## Checks`, so every target would have to supply an image with its toolchain. `bwrap()` reuses what `factory-setup` installs. The cost is an open network, which the agent needs for installs and checks anyway. A target whose checks need Docker gets it inside `bwrap()` instead ([ADR 0003](0003-docker-through-an-unprivileged-daemon.md)).
- **A cloud sandbox or an external orchestrator.** Still rejected, as in #7 and #15: both mean paid accounts without hard caps, or an orchestrator we would have to write. Sandcastle is a library, not an orchestrator.

## Consequences

- The factory repo gains a Node toolchain (`tsx`, `tsc`, `node:test`), and Sandcastle is pinned exactly behind one module.
- "Decide in a script, act in the workflow" becomes "act in the entrypoint". Triggers, concurrency, the daily cap, job timeouts and `report-failure` stay in YAML, because only the orchestrator can see them.
- The entrypoint converts the CLI's stream-json output into the existing transcript array, so `auth-failed`, `usage-limited` and `scripts/langfuse` keep their contract.
- A local run is a dry run: no OIDC, so it never writes to GitHub.
