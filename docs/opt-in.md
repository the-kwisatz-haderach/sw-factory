# Opting a repo in to the factory

A repo is **opted in** when the factory stub, `.github/workflows/factory.yml`, is on its default branch **and** it carries the `sw-factory-target` topic. `scripts/opt-in` gets it there. The design is in [§12 of the spec](factory-design.md#12-opting-a-target-repo-in).

## What the repo must, should and may contain

The factory never scaffolds any of these files. It reads them if they're there.

| | File | Why |
| --- | --- | --- |
| **Must** | `CLAUDE.md` on the default branch, with a `## Checks` section | The commands the agent's work is judged by. `scripts/opt-in` refuses without it, and every implementer run checks for it first. |
| **Should** | `CODING_STANDARDS.md` (or `CONTRIBUTING.md`) | Read by the implementer, and by review's Standards axis. |
| **Should** | `GLOSSARY.md` | The domain vocabulary. The implementer may add entries for concepts it introduces. |
| **Should** | `docs/adr/` | Decisions the implementer must respect. It records an ADR only when the decision is already in the ticket thread. |
| May | `.github/actions/factory-setup` | A composite action that installs the toolchain and dependencies before the agent runs. The agent works in a sandbox that sees the toolchain only through `PATH`, with a home of its own: install outside `~` (or into a `PATH` dir) and put it on `PATH`. Variables the action sets (`JAVA_HOME`, `GOPATH`, …) don't reach the agent. Without one, `PATH` holds the runner image's tools and the factory's Node 24 with npm, plus, if `package.json` declares a `packageManager`, corepack's `pnpm` and `yarn` shims at the pinned version. |
| May | The repository variable `FACTORY_DOCKER=true` | For `## Checks` that need Docker (Testcontainers, say): `gh variable set FACTORY_DOCKER --body true`. The implementer's agent then gets a Docker daemon of its own (`DOCKER_HOST`), rootless and unprivileged, so nothing it starts reaches the runner's credentials ([ADR 0003](adr/0003-docker-through-an-unprivileged-daemon.md)). Containers' mapped ports are on `localhost`. A dry run gets no Docker. |
| May | A Claude Code `Stop` hook in `.claude/settings.json` | Enforces the checks inside a run. |
| May | `docs/agents/triage-labels.md` | If it exists, the opt-in PR replaces it with the factory's mapping of the triage roles to `agent:` labels (`templates/triage-labels.md`). |

`CLAUDE.md` holds what the agent needs to work: the checks, and how to take screenshots. Standards go in the standards file.

## Opting in

You need the `gh` CLI logged in as the owner, and the shared Claude token from `claude setup-token`:

```bash
export CLAUDE_CODE_OAUTH_TOKEN=…                         # required
export LANGFUSE_PUBLIC_KEY=… LANGFUSE_SECRET_KEY=…      # optional: for Langfuse tracing (§11)
scripts/opt-in <owner/repo>        # opens the "Opt in to the factory" PR
# merge the PR
scripts/opt-in <owner/repo>        # adds the topic: opted in
```

Each run does only what's missing and reports what's already done, so it's safe to run again. The one exception is the secrets in your environment: they are set again on every run, since a secret's value can't be read back to compare. In order, it:

1. **Refuses** unless `CLAUDE.md` with `## Checks` is on the default branch.
2. **Refuses** a public repo unless you pass `--allow-public`. A public repo's Actions logs, PRs and review comments are public too. It also refuses if Actions is disabled, or limited to the repo's own actions, since the stub calls the factory's workflows.
3. Opens (or updates) the **"Opt in to the factory"** PR from `factory/opt-in`. It adds the stub (`templates/factory.yml`), plus the triage mapping if `docs/agents/triage-labels.md` exists. An outdated stub gets the same PR. A rerun resets the branch, so edits to it are lost.
4. Creates or fixes every `agent:` label in the names registry (`names.json`), `agent:explore` and `agent:spec` among them, with the factory's colours and descriptions. A repo opted in before explore or specs gets the missing label on the next run.
5. Sets the secrets that are in your environment. The values go to `gh secret set` on stdin, never to disk or the command line. It **stops** if `ANTHROPIC_API_KEY` exists on the repo as a secret or variable: that key outranks the Claude token and would switch runs to API billing. Delete it yourself; the script never does.
6. Checks that the official **Claude GitHub App** is installed on the repo. GitHub's API doesn't show App installations to a `gh` login, so the script asks you. If the App isn't installed, add the repo at <https://github.com/apps/claude/installations/new> and run again. This is the only manual step.
7. Adds the `sw-factory-target` topic once the stub is on the default branch.

The repo's open backlog appears on the Projects board at the next sweep. The board's Status field needs an **Exploring** option (between Triage and Ready) for tickets labelled `agent:explore`; add it by hand once, or the sweep fails on them.

The script doesn't touch branch protection, rulesets or required checks, and creates no other files.

## Checking

`scripts/opt-in --check <owner/repo>` changes nothing. It lists everything that isn't done and exits 1 if anything is. Secrets count only if they're set on the repo, not if they're in your environment. Since it can't ask, it reports the App as unconfirmed but doesn't fail on it.

## Opting out

`scripts/opt-in --opt-out <owner/repo>`:

- removes the topic
- opens an "Opt out of the factory" PR that deletes the stub
- deletes the factory's secrets, once the stub is off the default branch (until then the stub's events still start runs, which need the token)

It leaves the `agent:` labels (tickets may carry them) and the App installation alone, and says so. Like opting in, it takes two runs: run it, merge the PR, run it again.

### Opting out of the architecture scan only

The stub's `architecture-scan` job scans the repo every other day and files up to two **architecture candidates**, labelled `architecture-candidate` and `agent:needs-human` ([§8a of the spec](factory-design.md#8a-task-architecture-scan)). To keep the rest of the factory without it, delete that job from the repo's `.github/workflows/factory.yml`. There is no other switch. `scripts/opt-in` (and `--check`) then reports the stub as current, without the architecture scan, and never offers to put the job back; the scan's cron and its comment may go too. Only when the factory's stub itself changes does `scripts/opt-in` open a PR with the whole new stub, scan job included: delete the job on that PR's branch before merging it, and the PR still counts as current.

To scan by hand, run the `factory` workflow from the Actions tab (or `gh workflow run factory.yml -R <owner/repo>`) with every input empty. The first filing creates the `architecture-candidate` label if the repo doesn't have it.

### Opting out of explore only

The stub's `explore` job judges the tickets you label `agent:explore` and moves each to Ready or Needs human with a finding ([§8b of the spec](factory-design.md#8b-task-explore)). To keep the rest of the factory without it, delete that job from the repo's `.github/workflows/factory.yml`; leave the `task` input, which nothing else sets. As with the scan, `scripts/opt-in` then reports the stub as current, without explore, and never offers to put the job back, and the same goes for a stub without both jobs. When the factory's stub itself changes, delete the job again on the opt-in PR's branch before merging it. The `agent:explore` label is still created; on a repo without the job, adding it starts nothing.

## Rotating the credentials

The Claude token and the board PAT expire on one shared date, the factory repo's `CREDENTIALS_EXPIRE_ON` variable. A monthly workflow opens a "Rotate credentials" issue at least 30 days ahead. To rotate:

```bash
claude setup-token                                       # the new token
export CLAUDE_CODE_OAUTH_TOKEN=… BOARD_PAT=…             # both required
export LANGFUSE_PUBLIC_KEY=… LANGFUSE_SECRET_KEY=…      # optional
scripts/rotate-credentials <new expiry YYYY-MM-DD>
```

It runs `scripts/opt-in --rotate` on every `sw-factory-target` repo, which sets only the secrets. Then it sets the PAT on the factory repo, and finally the new expiry date. If a repo fails, the date stays as it was, so the reminder stays due: fix the repo and run the script again.

## Where the output goes

The output names the repo. Keep it in your terminal: the factory repo is public.
