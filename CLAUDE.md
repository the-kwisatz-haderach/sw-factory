## The factory

- **Public repo, private targets.** Everything written here (issues, PRs, commits, docs) is public. Name a target repo only as "the test target repo" (or "a target repo") and cite its runs by run id: no repo name, URL, code or ticket text. `scripts/run-report` output stays in your terminal.
- **Spec:** `docs/factory-design.md`. Large: list its headings and read the section you need (§6–§8 cover the task instructions and the two tasks; §13 lists what's still unverified).
- **A task spans the layers that change together:** its skill (`skills/<task>/SKILL.md`), its workflow (`.github/workflows/<task>.yml`), its scripts (`scripts/<task>/`), each tested in `scripts/test/<name>.test.sh`, and, for a task with a TypeScript entrypoint (the implementer, review, the architecture scan, explore and decompose, ADR 0001), its `src/<task>/`, tested with `node:test` next to each module. Decompose has no workflow of its own: it is the `decompose` job in `implementer.yml`, sharing the implementer's concurrency group. Sandcastle is imported only in `src/agent-session.ts`. A new trigger also changes the stub every target repo copies, `templates/factory.yml`. Files the agent writes and a script or the entrypoint reads (the outcome file, `ticket-classes`, `.factory-out/`) are contracts: change both sides.
- **Checks:** `scripts/check` runs everything CI runs (after `npm ci`, for the TypeScript). Standards for review: `CODING_STANDARDS.md`.
- **What an agent did in a run:** `scripts/run-report <owner/repo> <run-id>`, with `--calls` for each tool call, error and denial. The Actions log hides the agent's conversation.

## Agent skills

### Issue tracker

Issues live in GitHub Issues on this repo, managed with the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default labels: needs-triage, needs-info, ready-for-agent, ready-for-human, wontfix. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` plus `docs/adr/` at the repo root. See `docs/agents/domain.md`.
