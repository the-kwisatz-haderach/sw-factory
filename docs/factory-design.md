# Factory design

The design of the software factory that builds software across the owner's GitHub repositories. It is ready to hand off for building: every service slot names a product, and both v1 tasks, **implementer** and **automated review**, answer the five questions of the `software-factory` skill.

- **Vocabulary:** the `software-factory` skill (`.claude/skills/software-factory/SKILL.md`) and [`GLOSSARY.md`](../GLOSSARY.md). Terms used here: task, trigger, run, runner, ticket tracker, git host, orchestrator, observability platform, factory repo, target repo, ticket state, review verdict, task contract, factory skill.
- **Provenance:** every decision below was made on the wayfinder map [Software factory design](https://github.com/the-kwisatz-haderach/sw-factory/issues/2) and is recorded in full on the ticket linked from its section. This spec gathers those decisions in one place. Where it summarises, the ticket is the authority.
- **Open items** that must be checked while building are collected in [§13 Verify while building](#13-verify-while-building).

## Overview

How a ticket moves through the factory. Rounded boxes are **ticket states** (the `agent:` labels), and the two outlined groups are the two tasks, each running in the target repo's GitHub Actions. Every run, whatever its outcome, also writes a job summary, a transcript artifact and a Langfuse trace ([§11](#11-observability)). A scheduled board sweep in the factory repo mirrors the labels onto the Projects board ([§9](#9-bookkeeping-jobs)).

```mermaid
flowchart TD
    owner([Owner]):::human -- files ticket --> triage(["Triage<br/>no agent: label"])
    triage -- owner adds agent:ready --> ready(["agent:ready"]):::state

    ready -- "label event · 02:00 UTC backstop<br/>· chaining · rework dispatch" --> cap

    subgraph impl["Implementer run · 45 min"]
        cap{"Under the daily cap<br/>of 10 runs?"}
        claim["Pick oldest buildable agent:ready ticket<br/>claim: agent:in-progress"]
        work["Claude Code + factory plugin<br/>/factory:implementer<br/>classify, skills, ## Checks, factory:pr"]
        outcome{"Outcome file"}
        cap -- yes --> claim --> work --> outcome
    end

    cap -. "no: exit before claiming" .-> ready

    owner -- "adds agent:spec to a spec" --> building(["agent:spec<br/>Building"]):::state
    building -- "no sub-issues: the pick says decompose" --> cap
    subgraph decomp["Decompose job · 30 min"]
        slice["Claude Code /factory:decompose<br/>tickets file, checked whole"]
    end
    claim -. "a spec: claim it, then" .-> slice
    slice -- "files ≤ 12 sub-tickets with blocked_by edges,<br/>each agent:ready; spec back to Building; chain" --> ready
    slice -- "needs-human: a question" --> nh
    slice -- "run broke" --> failed
    outcome -- done --> pr["Push agent/issue-n<br/>PR as claude[bot]"]
    pr --> inreview(["agent:in-review"]):::state
    outcome -- needs-human --> nh(["agent:needs-human<br/>+ question or reason"]):::state
    outcome -- "run broke<br/>timeout, crash, no outcome" --> failed(["agent:failed<br/>+ run link"]):::state
    outcome -. "usage limit: re-queue" .-> ready
    outcome -. "done or needs-human:<br/>chain if tickets remain" .-> cap

    pr -- "PR opened or pushed" --> review
    pr -- "PR opened or pushed" --> ci["Target repo PR CI<br/>deterministic gate"]

    subgraph rev["Automated review run · 15 min"]
        review["Claude Code /factory:review<br/>Standards + Spec axes, cold read"]
        verdict{"Review verdict<br/>factory/review status"}
        review --> verdict
    end

    verdict -- "fail, rounds 1–2:<br/>rework" --> ready
    verdict -- "fail, 3rd round" --> nh
    verdict -- pass --> humanreview["Owner reviews the PR"]:::human
    ci --> humanreview

    humanreview -- merge --> done(["Done: closed"])
    humanreview -- close unmerged --> nh
    humanreview -- "comment, re-add agent:ready" --> ready
    nh -- "owner updates ticket,<br/>re-adds agent:ready" --> ready
    failed -- "owner re-adds agent:ready" --> ready

    classDef human fill:#fde68a,stroke:#b45309,color:#000
    classDef state fill:#dbeafe,stroke:#1d4ed8,color:#000
```

## Contents

1. [Problem and standing constraints](#1-problem-and-standing-constraints)
2. [Services](#2-services)
3. [Topology](#3-topology)
4. [Identity and secrets](#4-identity-and-secrets)
5. [Ticket states](#5-ticket-states)
6. [Task instructions](#6-task-instructions)
7. [Task: implementer](#7-task-implementer)
8. [Task: automated review](#8-task-automated-review)
   - 8a. [Task: architecture scan](#8a-task-architecture-scan)
   - 8b. [Task: explore](#8b-task-explore)
   - 8c. [Task: decompose](#8c-task-decompose)
9. [Bookkeeping jobs](#9-bookkeeping-jobs)
10. [Brakes](#10-brakes)
11. [Observability](#11-observability)
12. [Opting a target repo in](#12-opting-a-target-repo-in)
13. [Verify while building](#13-verify-while-building)
14. [Out of scope](#14-out-of-scope)

---

## 1. Problem and standing constraints

**Problem:** ready tickets that nobody builds, and their PRs waiting for review. So v1 has two tasks, **implementer** and **automated review**, and a human reviews every PR into the default branch (a sub-PR into a spec's integration branch is merged on a review pass, [ADR 0002](adr/0002-sub-prs-merge-into-the-integration-branch.md)). An **architecture scan** ([§8a](#8a-task-architecture-scan)), **explore** ([§8b](#8b-task-explore)) and **decompose** ([§8c](#8c-task-decompose)), which slices a Building spec into sub-tickets, came after.

**Standing constraints:**

- **One human.** The only human is the owner, `the-kwisatz-haderach`. Every target repo is on GitHub under that account, and one project is one target repo.
- **Model payment:** the owner's existing **Claude subscription** (Max to start), through a `claude setup-token` OAuth token, never an API key. The owner has verified that such a token authenticates the Claude Code Action ([#12](https://github.com/the-kwisatz-haderach/sw-factory/issues/12)).
- **No surprise bills.** No paid service without a hard spending cap. Free tiers are preferred, and slow is acceptable.
- **Split of ownership.** The **factory repo** owns the infrastructure and the **generic** task definitions. Each **target repo** owns its project-specific skills, domain language and automated-check commands.
- **Explicit opt-in.** Nothing runs in a repo that hasn't opted in ([§12](#12-opting-a-target-repo-in)).

## 2. Services

| Slot | Product | Decided in |
| --- | --- | --- |
| Ticket tracker | **GitHub Issues** in each target repo (the source of truth), plus one user-owned **GitHub Projects v2 board** across all target repos, used as a read-only view | [#6](https://github.com/the-kwisatz-haderach/sw-factory/issues/6), [#9](https://github.com/the-kwisatz-haderach/sw-factory/issues/9) |
| Ticket source | **None in v1.** The owner files tickets by hand. (The map never charted a ticket source; this records that gap as a deliberate none.) | — |
| Git host | **GitHub** (personal account, GitHub Free) | [Map Notes](https://github.com/the-kwisatz-haderach/sw-factory/issues/2) |
| Orchestrator | **GitHub Actions**: target-repo events and schedules, a stub workflow calling reusable workflows, and concurrency groups | [#7](https://github.com/the-kwisatz-haderach/sw-factory/issues/7) |
| Runner | **GitHub-hosted Actions runners** (a fresh VM per job) in the target repo | [#7](https://github.com/the-kwisatz-haderach/sw-factory/issues/7) |
| Observability platform | **Langfuse Cloud, Hobby plan (free, no card), EU region**, plus Actions run pages, transcript artifacts and job summaries | [#16](https://github.com/the-kwisatz-haderach/sw-factory/issues/16) |

The model is Claude Code, paid for by the subscription ([#3](https://github.com/the-kwisatz-haderach/sw-factory/issues/3)). Both tasks run the Claude Code CLI itself, in a **Sandcastle `bwrap()` sandbox** on the runner, each driven by a TypeScript entrypoint ([ADR 0001](adr/0001-sandboxed-agent-session-and-ts-entrypoint.md); review first, in [#43](https://github.com/the-kwisatz-haderach/sw-factory/issues/43), then the implementer): `@ai-hero/sandcastle` is a library, pinned exactly behind `src/agent-session.ts`, not a service. Both pin Opus (`--model claude-opus-5-5`, [§8](#8-task-automated-review)).

With no ticket source, the skill's question "what stops a ticket source filing the same ticket twice?" doesn't apply in v1.

**Rejected alternatives** (details on the tickets):

- an external orchestrator layer such as Cloudflare Workers ([#15](https://github.com/the-kwisatz-haderach/sw-factory/issues/15))
- Claude Code cloud scheduled tasks: vendor lock-in, they post as the owner, and they have an hourly cap ([#14](https://github.com/the-kwisatz-haderach/sw-factory/issues/14))
- sandbox services, which would need a non-Actions orchestrator
- a self-hosted Langfuse, paid Langfuse plans, or a deliberate "none" for observability

## 3. Topology

```
target repo (private)                              factory repo (public)
┌───────────────────────────────────┐              ┌───────────────────────────────────────┐
│ .github/workflows/factory.yml     │  workflow_   │ .github/workflows/implementer.yml     │
│   (stub; forwards only)           │──call @main─▶│ .github/workflows/review.yml          │
│                                   │              │ …/workflows/architecture-scan.yml     │
│                                   │              │ .github/workflows/explore.yml         │
│ CLAUDE.md  (## Checks)            │              │ plugin `factory` (skills/, system.md) │
│ secrets: CLAUDE_CODE_OAUTH_TOKEN, │              │ scripts/opt-in, rotate-credentials,   │
│          LANGFUSE_* (optional)    │              │   Langfuse upload script              │
│ labels: agent:*                   │              │ board sweep + rotation reminder (cron)│
│ topic: sw-factory-target          │              │ docs/opt-in.md                        │
└───────────────────────────────────┘              └───────────────────────────────────────┘
        runs, minutes, logs, secrets                  classic PAT for the board (only here)
        all belong to the target repo
```

- **Events don't cross repos**, so each target repo holds a thin **stub** that calls the factory's **reusable workflows** (`workflow_call`), pinned to `@main` for now and to release tags once things are stable ([#5](https://github.com/the-kwisatz-haderach/sw-factory/issues/5), [#7](https://github.com/the-kwisatz-haderach/sw-factory/issues/7)).
- **The run lives in the caller.** Minutes, logs and secrets all belong to the target repo. Billing for hosted runners "is always associated with the caller".
- **The factory repo is public.** That's required for it to serve any public target, and nothing secret lives in it. Agent jobs belong in **private** target repos, because public-repo logs are readable by any logged-in GitHub user ([#4](https://github.com/the-kwisatz-haderach/sw-factory/issues/4)).
- **The stub only forwards.** Routing filters, the allowlist, concurrency, timeouts and caps all live in the reusable workflows, so changing them never means touching a target repo ([#18](https://github.com/the-kwisatz-haderach/sw-factory/issues/18)).

### Factory repo contents (to build)

| Path | Purpose |
| --- | --- |
| `.github/workflows/implementer.yml` | Reusable workflow for the implementer task |
| `.github/workflows/review.yml` | Reusable workflow for the automated review task |
| `.github/workflows/architecture-scan.yml`, `scripts/architecture-scan/` | Reusable workflow for the architecture scan task, with its gate and filing scripts ([§8a](#8a-task-architecture-scan)) |
| `.github/workflows/explore.yml`, `scripts/explore/` | Reusable workflow for the explore task, with its writes check ([§8b](#8b-task-explore)) |
| `scripts/decompose/` | The decompose task's filing script; the task runs as a job in `implementer.yml` ([§8c](#8c-task-decompose)) |
| plugin root: `.claude-plugin/`, `skills/`, `system.md` | The `factory` Claude Code plugin ([§6](#6-task-instructions)) |
| `src/`, `package.json` | TypeScript entrypoints, run with `tsx`: `src/implementer/main.ts`, `src/review/main.ts`, `src/architecture-scan/main.ts`, `src/explore/main.ts` and `src/decompose/main.ts` drive the tasks, `src/agent-session.ts` is the one module that knows Sandcastle, `src/transcript.ts` turns the CLI's stream-json into the transcript array, and `scripts/setup-sandbox` installs the sandbox on the runner ([ADR 0001](adr/0001-sandboxed-agent-session-and-ts-entrypoint.md)) |
| `names.json`, `scripts/names`, `scripts/names.jq`, `src/names.ts` | The names registry: the one place the factory's names are spelled (so far the ticket-state labels, the agent branch prefixes `agent/issue-` and `agent/spec-`, and the routes `done`, `needs-human`, `checks-changed` and `merge-conflict`), read by the shell helper, the jq module and the TypeScript module; `scripts/check-conventions` rejects a name spelled in a script or source, and an unregistered one in a workflow |
| `scripts/langfuse/` | `payloads` turns a run's transcript (the entrypoint's array of SDK messages, the shape `claude-code-action`'s `execution_file` had) into one trace's requests; `upload` sends them, best-effort ([§11](#11-observability)) |
| `scripts/opt-in` | Converging opt-in, `--check` and `--opt-out` ([§12](#12-opting-a-target-repo-in)) |
| `scripts/rotate-credentials` | Sets new secrets across every opted-in repo through `scripts/opt-in --rotate` ([§4](#4-identity-and-secrets)) |
| `.github/workflows/board-sweep.yml`, `scripts/board/` | Board sweep (cron): syncs the Projects board from target-repo labels ([§9](#9-bookkeeping-jobs)) |
| `.github/workflows/rotation-reminder.yml`, `scripts/rotation/` | Rotation reminder (monthly cron): opens a "Rotate credentials" issue ([§4](#4-identity-and-secrets)) |
| `docs/opt-in.md` | What a target repo must, should and may contain |
| `.github/workflows/ci.yml`, `scripts/check` | The factory repo's own checks: script tests, `tsc --noEmit` and `node:test`, conventions, shellcheck, actionlint |
| `scripts/run-report` | Local: digests a run's transcript and outcome artifacts, since the Actions log hides the agent's conversation; `--calls` lists each tool call, marking errors and denials |

## 4. Identity and secrets

Decided in [#8](https://github.com/the-kwisatz-haderach/sw-factory/issues/8).

| Who writes | Identity | Why |
| --- | --- | --- |
| The agent: commits, PRs, review comments, ticket comments | **Official Claude GitHub App** (`claude[bot]`), token via OIDC (`id-token: write`), scoped to one repo and revoked when the step ends | No stored GitHub secret. Its PRs and pushes trigger CI and review. The owner didn't author the PR, so the owner can approve it. |
| Bookkeeping: labels, claims, status comments, `factory/review` commit status | **`GITHUB_TOKEN`** | Its events never start runs, which is intended. |
| The Projects board | **Classic PAT** (`project` + `repo`, 1-year expiry), stored **only in the factory repo** | The only token type that can write to a user-owned project. It's kept away from every step the agent can reach. Only the board sweep's step receives it, and the sweep runs on whatever branch is dispatched, so anyone who can push to the factory repo can reach it. Today that's the owner alone; the agent writes only to target repos. |

**Rejected:**

- an app of our own, which would put a private key in every repo
- a PAT for agent writes, which acts as the owner, and the owner can't approve their own PRs
- `GITHUB_TOKEN` for agent writes, because its PRs trigger no CI or review

**Secrets in each target repo** (passed explicitly with `secrets:`, never `inherit`):

- `CLAUDE_CODE_OAUTH_TOKEN`: required. One shared `setup-token` token, valid for 1 year.
- `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`: optional. Without them the repo isn't traced.
- `ANTHROPIC_API_KEY` must **never** exist. It outranks the OAuth token and would switch runs to API billing.

**Trigger gate:**

- Each reusable workflow has an **allowlist input**, default `the-kwisatz-haderach,claude[bot]` (explore's, a human trigger only, leaves out `claude[bot]`), which the stub can override. It checks **who performed the triggering action** (who labelled, who pushed), not who opened the issue.
- `claude[bot]` is on the allowlist, but its events start a run only for triggers a task names explicitly. In v1 that's PR `opened`/`synchronize` on an agent branch, which starts automated review. Neither task runs `claude-code-action` any more, so each job's `if` is its only gate: there is no `allowed_bots`.

**What the agent can reach:**

- **Both tasks:** the agent session runs in a `bwrap()` sandbox with its own PID namespace, so no runner process is visible to it. Its environment is `CLAUDE_CODE_OAUTH_TOKEN` alone, plus `PATH`, `HOME` (a private one) and `TMPDIR`. bwrap itself stays in the sandbox as its PID 1, with the environment of the process that started it, so `src/agent-session.ts` starts the session in a child process that holds only `PATH`, `HOME`, `TMPDIR` and `LANG`, never the entrypoint's GitHub token or the job's OIDC variables. CI's live test checks every process in the sandbox for host variables. A target whose `## Checks` need Docker sets the repository variable `FACTORY_DOCKER=true`; the implementer's sandbox then also gets `DOCKER_HOST` and the socket of a rootless daemon run by a user with no sudo, started just before the session and stopped right after it, before any step that mints a token ([ADR 0003](adr/0003-docker-through-an-unprivileged-daemon.md)). The factory plugin and `.factory-run/` are read-only; the rest of the checkout is writable. The toolchain is what's on the runner's `PATH`, mounted read-only: the runner image's tools, the factory's Node 24 with npm and corepack, and the `claude` CLI; for the implementer, also whatever the target's `factory-setup` puts there and, when the target's `package.json` declares a `packageManager`, corepack's `pnpm` and `yarn` shims beside `node`, which run the version the target pins, downloaded into the private home on first use ([#95](https://github.com/the-kwisatz-haderach/sw-factory/issues/95)). The network is open ([ADR 0001](adr/0001-sandboxed-agent-session-and-ts-entrypoint.md)).
- **Review:** the checkout's git dir is read-only too, since later steps run git there with tokens. The entrypoint holds the job's read-only `GITHUB_TOKEN` for its reads, and the job has no `id-token`.
- **Implementer:** the git dir is writable, since the agent commits, but Sandcastle mounts its `config`, `hooks` and `info` read-only, so nothing the agent leaves there runs in the steps that push with a minted `claude[bot]` token. Those steps' `git status` doesn't recurse into submodules either, whose config the agent could write. The entrypoint holds the job's `GITHUB_TOKEN` for its reads. The job keeps `id-token: write` for the push and hand-back steps, out of the sandbox's reach ([§13](#13-verify-while-building) item 18).

**Rotation:**

- The Claude token and the board PAT are created on the same day and share one expiry date, stored as the factory repo variable `CREDENTIALS_EXPIRE_ON` (`YYYY-MM-DD`).
- A monthly scheduled workflow opens a "Rotate credentials" issue at least 30 days before that date. Runs are at most 31 days apart, so it opens on the first run with 60 or fewer days left, unless an open issue already has that exact title. A missing or malformed date fails the run rather than skipping it. The issue lists the steps: a new `setup-token`, a new board PAT, then the script.
- The rotation script, `scripts/rotate-credentials <new expiry>`, sets the new Claude token (and the Langfuse keys, which never expire, if exported) on every repo carrying the `sw-factory-target` topic, by running `scripts/opt-in --rotate` on each. That mode decides the secrets only, with the same code as opting in, and requires the new token in the environment. It then sets `BOARD_PAT` on the factory repo. It requires both credentials, since they share the date, and moves `CREDENTIALS_EXPIRE_ON` only once every repo has the token, so a failed rotation keeps the reminder due. Built in [#37](https://github.com/the-kwisatz-haderach/sw-factory/issues/37).
- If rotation slips, runs fail with `authentication_failed` and the board sweep fails.

## 5. Ticket states

Decided in [#9](https://github.com/the-kwisatz-haderach/sw-factory/issues/9) and amended by [#19](https://github.com/the-kwisatz-haderach/sw-factory/issues/19). A ticket has one `agent:` label at a time in its target repo. The labels are the source of truth, and the board only mirrors them. The labels are spelled in one place, the names registry (`names.json`, its `labels` family), which also holds each label's description and colour: opt-in creates every label it holds, the board sweep's Status mapping is keyed by it, and `scripts/check-conventions` fails a label spelled in a script or source, or an unregistered one in a workflow.

| Ticket state | Label | Set by |
| --- | --- | --- |
| Triage | _(no `agent:` label)_ | anyone filing a ticket |
| Exploring | `agent:explore` | an allowlisted actor, which is **the only human trigger for explore**: the factory judges whether the ticket has merit and is an easy call ([§8b](#8b-task-explore)) |
| Building | `agent:spec` | an allowlisted actor, on a **spec**: the factory builds the whole spec, its sub-tickets on the spec's integration branch, into one PR ([#77](https://github.com/the-kwisatz-haderach/sw-factory/issues/77)). Opt-in creates the label and the sweep shows it. It starts the implementer: a spec with no sub-issues is decomposed ([§8c](#8c-task-decompose)), and its sub-tickets are built. Decompose puts a spec it sliced back here, and its usage-limit re-queue does too |
| Ready | `agent:ready` | an allowlisted actor, which is **the only human trigger for the implementer**; or the workflow (`github-actions[bot]`) on a review fail or usage-limit re-queue, or on an explore finding that is an easy call; or decompose, on each sub-ticket it files, and the pick, on a Building spec's unlabelled sub-tickets |
| In progress | `agent:in-progress` | the run's claim: it swaps out `agent:ready` (the implementer), `agent:spec` (a spec the implementer decomposes) or `agent:explore` (explore's batch) with `GITHUB_TOKEN` |
| In review | `agent:in-review` | the workflow, when it opens or updates the PR |
| Needs human | `agent:needs-human` | the workflow acting on a `needs-human` outcome (a question or a give-up), on a failed pre-flight, on a branch that changes `CLAUDE.md`'s `## Checks` section, or on the rework cap, always with a comment and the run link; or the architecture scan's filing step, on each **architecture candidate** it files ([§8a](#8a-task-architecture-scan)); or explore's posting step, on each finding that isn't an easy call, and its hand-back of an architecture candidate labelled `agent:explore` ([§8b](#8b-task-explore)); or decompose, on a spec it can't slice without guessing, with its question ([§8c](#8c-task-decompose)) |
| Failed | `agent:failed` | the failure follow-up job, when the run broke (timeout, cancel, crash, expired token, missing or malformed outcome file, a tickets file decompose refused), with a comment and the run link |
| Done | closed: merged, or closed as "not planned" | GitHub / owner |

- **The way back in is always re-adding `agent:ready` on the ticket.** Comments alone never start a run, and each run reads the whole thread. Labels and comments on the PR never start an implementer run.
- A run that finds no `agent:ready` ticket exits without doing anything.
- **Needs human** means the ticket waits on purpose for a human to change or decide something first: an agent's question or give-up, a run the factory can't start or judge as things stand, or a proposal the factory filed that needs a human's decisions before it can be Ready. An **architecture candidate** is that last kind: a ticket the factory files proposing one deepening refactor in a target repo, labelled `architecture-candidate` as well. It enters Needs human directly, never Triage.
- **Failed vs needs-human:**
  - Failed means the *run* broke, so a plain retry may work.
  - Needs-human means the *agent* deliberately handed the ticket back, or the factory filed a proposal, so the ticket needs changing or deciding first.
  - Several failed tickets at once point to a problem in the factory.
- **A usage-limited run is not Failed.** It goes back to Ready ([§10](#10-brakes)).
- **Ticket ↔ PR:** the PR body says `Closes #<n>`. When a PR closes **unmerged**, its ticket moves from `agent:in-review` to `agent:needs-human`, with a comment. **Built ([#33](https://github.com/the-kwisatz-haderach/sw-factory/issues/33)):** the stub forwards `pull_request: closed`, and review's `handback` job (`scripts/review/handback-ticket`, `handback-skip`) moves the ticket of an unmerged agent PR with `GITHUB_TOKEN`, so no run starts. It ignores merged PRs and non-agent PRs, and leaves alone a ticket that is closed or no longer `agent:in-review`. A finished spec's PR (`agent/spec-<n>`) hands back the spec, whose sub-tickets stay closed; its comment says to re-add `agent:spec`, not `agent:ready` ([§13](#13-verify-while-building) item 13). A broken review run leaves the ticket in `agent:in-review`, since the `error` status shows on the PR.
- **Board:**
  - The built-in Status field has 9 options mirroring the table, in its order (Exploring and then Building between Triage and Ready), set by the sweep from labels only. The Exploring and Building options are each added to the board by hand, once: until one exists, the sweep fails on each ticket that maps to it (`The Status field has no option 'Building'. Add it to the board by hand, once`), and the run fails after the other writes.
  - The board holds tickets only (each PR shows on its ticket) and covers every open issue in every opted-in repo, grouped by repository.
- **Triage-skill mapping** (in a target repo's `docs/agents/triage-labels.md`, if it has one):
  - `needs-triage` → no label
  - `needs-info` and `ready-for-human` → `agent:needs-human`
  - `ready-for-agent` → `agent:ready`
  - `wontfix` → close as "not planned"; the `wontfix` label isn't used
  - no role maps to `agent:explore`: the owner adds it by hand to a ticket they want judged, typically a `needs-triage` one

## 6. Task instructions

Decided in [#17](https://github.com/the-kwisatz-haderach/sw-factory/issues/17).

### Delivery: the factory repo is a Claude Code plugin

- The reusable workflow checks out the factory repo with `repository: ${{ job.workflow_repository }}` and `ref: ${{ job.workflow_sha }}`. The instructions therefore come from the exact commit of the running workflow, and version skew is impossible.
- The checkout is kept out of the target repo's git status (via `.git/info/exclude`, or by checking the target out into a sibling directory), so the agent can't commit factory files.
- Plugin skills live under `skills/` at the plugin root, so a nested checkout doesn't load them a second time.
- The plugin is loaded with `claude_args: --plugin-dir <path>`. The fallback is `plugin_marketplaces: ./<path>` with `plugins: factory@…`.
- Locally: `claude --plugin-dir ../sw-factory --append-system-prompt-file ../sw-factory/system.md`, then `/factory:implementer 42`.
- Later: a tag-pinned release `.zip` once the stubs move to release tags.

### Two layers

1. **One task skill per task**, `factory:implementer`, `factory:review`, `factory:architecture-scan` and `factory:explore` (`disable-model-invocation: true`).
   - Each holds the full procedure and the **task contract**.
   - The action's `prompt` is `/factory:implementer` (or `/factory:review`) plus run context: ticket, PR and rework round. The scan's entrypoint prompts `/factory:architecture-scan` plus its output directory and the last closed candidates; explore's prompts `/factory:explore` plus its output directory, the batch and each batched ticket's whole thread.
2. **A short shared `system.md`**, passed with `--append-system-prompt-file`. It holds only:
   - **Precedence:** task contract, then target repo, then factory skills.
   - **Hard prohibitions:** never touch labels, never touch `.github/workflows/`, never weaken checks, always write the outcome file.

   It goes in the system prompt because `CLAUDE.md` and skill text both arrive as user messages.

- The generic layer never carries project knowledge.
- The target repo's `CLAUDE.md`, `.claude/skills`, `.claude/settings.json` (hooks) and `.mcp.json` load as usual.
- On PR events the review workflow restores `.claude/`, `.mcp.json`, `CLAUDE.md` and the standards files (`CODING_STANDARDS.md`, `CONTRIBUTING.md`) from the base branch, so a PR can't rewrite the standards it is reviewed against. The action has a restore of its own, but its docs leave unclear whether it covers a bot's PR run with a `prompt`, so the factory doesn't rely on it ([#29](https://github.com/the-kwisatz-haderach/sw-factory/issues/29)).

### Factory skills (v1)

- **Vendored** from `mattpocock-skills` (MIT; keep the notices, including `pr`'s Humanlayer credit) and adapted for unattended runs:
  - every "ask the user" becomes a `needs-human` outcome
  - no dependency on `docs/agents/*`
  - cross-references renamed to `factory:` names
  - each skill records its upstream version; re-syncing is a deliberate factory-repo PR
- **Set:**
  - `factory:tdd`
  - `factory:diagnosing-bugs`
  - `factory:codebase-design`
  - `factory:domain-modeling`
  - `factory:pr`
  - upstream `code-review`, folded into `factory:review`
  - `factory:improve-codebase-architecture`, called only by `factory:architecture-scan` ([#49](https://github.com/the-kwisatz-haderach/sw-factory/issues/49)). Upstream's HTML report, browser and grilling loop are replaced by a ranked candidates file the scan's entrypoint plans issues from; the human grills a filed candidate afterwards.
- **Fixed steps, not model choice.** The task skill invokes the factory skills at fixed points ([§7](#7-task-implementer), [§8](#8-task-automated-review)), through the Skill tool. Factory skills therefore stay model-invocable: `disable-model-invocation: true` makes the Skill tool refuse a skill, which would block the task skill too. Instead, each factory skill's `description` restricts it to calls from a task skill ([#25](https://github.com/the-kwisatz-haderach/sw-factory/issues/25)).
- **Same-name override:** a target-repo skill with the exact name (`tdd`, `diagnosing-bugs`, `codebase-design`, `domain-modeling`, `pr`) replaces the factory skill at that step entirely, with no merging.
  - Not `improve-codebase-architecture`: the scan always calls the factory's, since a target repo's interactive copy would hang an unattended run.
  - The task contract and the deterministic checks still win over both.
  - Which version ran is logged in the job summary and as a Langfuse attribute.
  - Other project skills stay model-invocable as project knowledge.
- **Left out:**
  - human-in-the-loop skills: grilling, prototype, wizard, wayfinder, triage, to-tickets, to-spec (`factory:grill-candidate` carries its own grilling method instead; below)
  - `research`
  - `implement`, which the implementer task replaces

### Local skill: `factory:grill-candidate`

The one factory skill run by the owner rather than a task ([#51](https://github.com/the-kwisatz-haderach/sw-factory/issues/51)). Written for the factory, not vendored, and `disable-model-invocation: true`: the owner runs `/factory:grill-candidate <issue>` in a local checkout of the target repo, with the factory loaded through `--plugin-dir` and no `system.md`, whose prohibitions (labels, the outcome file) are for unattended runs.

- **Input:** one architecture candidate. The skill reads its body and every comment first.
- **Session:** attended, so the owner makes every decision. It grills in rounds, each question with a recommended answer, and applies the domain checks itself (glossary clashes, fuzzy terms, edge-case scenarios, conflicts with an ADR, ADR-worthiness from `factory:domain-modeling`'s `ADR-FORMAT.md`). The upstream `grilling` and `domain-modeling` don't fit as they are: the first is left out above, and the factory's `domain-modeling` is unattended and writes to the repo.
- **Writes:** nothing to the checkout. One "Grilling outcome" comment on the ticket, posted once the owner approves the draft, with headings for the interface shape, what sits behind the seam, the tests, what is ruled out, glossary terms, ADR-worthy decisions, and anything still open. The issue body is never edited.
- **Hand-off:** it then asks whether to swap `agent:needs-human` for `agent:ready`, and changes the labels only on an explicit yes. The implementer then builds the candidate as a refactor, writing the glossary terms and ADRs the comment lists, each ADR citing the comment ([Domain docs](#domain-docs)).

### What the target repo provides

| File | Status |
| --- | --- |
| `CLAUDE.md` with a `## Checks` section | **Required.** Enforced by `scripts/opt-in` and by a pre-flight in every implementer run. |
| `CODING_STANDARDS.md` (or `CONTRIBUTING.md`) | Expected: read by the implementer and by review's Standards axis |
| `GLOSSARY.md` | Expected |
| `docs/adr/` | Expected |
| `.github/actions/factory-setup` | Optional composite action that installs the toolchain and dependencies |
| Claude Code `Stop` hook in `.claude/settings.json` | Optional: enforces checks inside a run |

- "Expected" means a skill uses the file if it's present and carries on silently if it isn't.
- `CLAUDE.md` holds what the agent needs: the checks, and how to take screenshots. Standards live in the standards file.
- The factory never scaffolds any of these files.

### Domain docs

- **`GLOSSARY.md`:** the implementer may add or update entries for concepts its change introduces, via `factory:domain-modeling`, creating the file lazily.
- **ADRs: the factory records decisions but never makes them.**
  - The implementer writes an ADR only when the decision is already in the ticket thread, and the ADR cites that comment. For an architecture candidate, that comment is the "Grilling outcome".
  - An ADR-worthy decision missing from the thread → Stop with `needs-human`, giving the question and a recommended answer.
  - A ticket that contradicts an existing ADR → Stop, "premise is wrong", unless the ticket explicitly asks for supersession.
  - A new or superseded ADR is a one-way door in **Merge Danger**.

## 7. Task: implementer

Decided in [#10](https://github.com/the-kwisatz-haderach/sw-factory/issues/10) and amended by [#17](https://github.com/the-kwisatz-haderach/sw-factory/issues/17) and [#19](https://github.com/the-kwisatz-haderach/sw-factory/issues/19).

### 1. What triggers it?

- An allowlisted actor adds `agent:ready` (`issues: labeled`).
- An allowlisted actor adds `agent:spec` to a spec, making it **Building** (`issues: labeled`, the same checks as `agent:ready`). It starts no other task (`scripts/test/spec-routing-contract.test.sh`).
- The **daily backstop** `schedule` at **02:00 UTC**.
- **Chaining:** `workflow_dispatch` from the previous run's final step, with no inputs ([§10](#10-brakes)). A dispatch with only a PR input is review's backstop ([§8](#8-task-automated-review)) and starts no implementer run (`scripts/test/review-dispatch-contract.test.sh`). Nor does one with `task: explore`, which is explore's chaining (`scripts/test/architecture-scan-routing-contract.test.sh`).
- **Rework:** `workflow_dispatch` from a failed review, with ticket, PR and round inputs ([§8](#8-task-automated-review)).

Each triggered or chained run takes the ticket the **pick** chooses ([step 2](#2-what-does-it-do-and-which-services-does-it-read-and-write)), not necessarily the one that triggered it. The labels are the queue, so a pending run cancelled by the concurrency group strands no ticket.

### 2. What does it do, and which services does it read and write?

In order:

1. **Daily cap:** if this repo has already had `DAILY_CAP` (10) implementer runs today (UTC), exit **before claiming**, with a job-summary note ([§10](#10-brakes)). A run counts once it has claimed a ticket (`scripts/implementer/runs-today`), so a run that finds nothing to do, hands back at pre-flight or stops at the cap costs nothing against it.
2. **Pick** the ticket: a Building spec to finish comes first ([Finishing a spec](#finishing-a-spec)); else the oldest `agent:ready` ticket, pull requests ignored, that is either a plain ticket or a **sub-ticket** on its spec's **frontier** (`src/implementer/pick.ts`, from a snapshot of every open issue). A Ready sub-ticket is skipped unless its spec is Building (`agent:spec`, open, in the same repo) and it has no open blocker (`issue_dependencies_summary.blocked_by` is 0: any close of a blocker, not planned included, resolves it). Built as a plain ticket, it would land on the default branch out of order. Plain tickets and frontier sub-tickets are ordered together by age. If nothing is buildable, exit. The chain step and the entrypoint's dry run ask the same module, so they always agree. It runs on bare Node 24, before the factory's packages are installed.
   - **Readying:** every answer also lists a Building spec's open sub-tickets that have no `agent:` label at all, and the step labels them `agent:ready` (`GITHUB_TOKEN`, so no run starts) before it acts on the pick, which already counts them Ready. A sub-ticket in Needs human, Failed or any other `agent:` state is left alone. So adding `agent:spec` readies the spec's sub-tickets, and the same run can build one.
   - **Base and PR target:** a build names both. A plain ticket's are the default branch. A sub-ticket's are its spec's **integration branch** `agent/spec-<s>` (ADR 0002); the step sets `SPEC`, `BASE_BRANCH` and `PR_BASE`.
   - **Decompose:** a Building spec with no sub-issues, open or closed (`sub_issues_summary.total` is 0), comes ahead of every Ready ticket, the oldest first, and after a spec to finish. The answer is *decompose spec N*: the step sets `DECOMPOSE` (not `SPEC`, which names a sub-ticket's spec), skips pre-flight, claims the spec at step 4 (`agent:spec` → `agent:in-progress`, in the same `Claim the ticket` step, so it counts in the daily cap) and does nothing else. The `decompose` job slices it ([§8c](#8c-task-decompose)).
3. **Pre-flight:** without `CLAUDE.md` `## Checks` on the default branch, set `agent:needs-human` with a comment before any tokens are spent.
4. **Claim:** swap `agent:ready` (or, finishing a Building spec, `agent:spec`) → `agent:in-progress` (`GITHUB_TOKEN`).
5. **Set up:**
   - for a sub-ticket, make sure the integration branch exists: the first run that needs it cuts it from the default branch's tip, later runs reuse it as it is (`scripts/implementer/integration-branch`, `GITHUB_TOKEN`). It isn't synced with the default branch while the spec is building
   - check out the target repo: the open PR's branch, else the base
   - set up the sandbox: `scripts/setup-sandbox` on the Node 24 the pick set up, before `factory-setup`, so the target's own toolchain comes first on `PATH`. then `scripts/setup-corepack`, which runs `corepack enable` when the target's `package.json` declares a `packageManager`, so a pnpm or yarn target needs no `factory-setup` for it
   - run `.github/actions/factory-setup` if it exists. Only what it puts on `PATH` reaches the agent; variables it sets don't (`docs/opt-in.md`)
   - check out the factory plugin at `job.workflow_sha`
6. **Branch:** use the fixed branch `agent/issue-<n>`. If it has an open PR, **continue it**: new commits, no force-push, reading the ticket thread plus the PR's review comments. The exception is a sub-PR whose head review already passed (`factory/review` is `success`) and which `scripts/review/merge-skip` would merge: its merge was refused and the owner re-queued the ticket. The run merges it as review's merge job does (`scripts/review/merge-sub-pr`), runs no agent and chains; a merge refused again hands the ticket back without failing the run. Otherwise branch from the base (the default branch, or a sub-ticket's integration branch); on `done`, a leftover `agent/issue-<n>` with no open PR (its PR closed or merged) is deleted before the push.
7. **Agent session** (`src/implementer/main.ts`, prompt `/factory:implementer` plus context). The entrypoint makes the branch, writes `.factory-run/` (`ticket.md`; `pr.md` when continuing a PR; for a sub-ticket, `spec.md`, the spec's thread, and `blockers.md`, the bodies of its closed blockers' PRs merged into the integration branch) and the `claude[bot]` commit identity, then runs `claude --print` in `bwrap()` ([§4](#4-identity-and-secrets) What the agent can reach), on Opus, with one iteration and the `head` branch strategy, and aborts the session 39 min after the entrypoint started. Tools not in `src/implementer/session.ts`'s list are denied (`dontAsk`). The agent writes `pr-body.md` and the outcome file to `.factory-out/`, since `.factory-run/` is read-only. The task skill:
   - classifies the ticket and records the class in the job summary:
     - bug fix → `diagnosing-bugs` → `tdd`
     - behaviour change → `tdd`
     - refactor → `codebase-design`
     - docs or config → no skill
     - a new or renamed concept also → `domain-modeling` (reads `GLOSSARY.md` first)
     - fits no class → Stop, "not actionable"
   - runs the `## Checks` commands
   - finishes with `factory:pr`, which writes `pr-body.md`
   - writes the **outcome file**: `done`, or `needs-human` with a question or give-up reason. It also carries the ticket class, the skills called and the unrelated issues noticed, which the job summary step (`scripts/run-summary`) writes to the job summary. The skills listed are the Skill tool calls in the transcript, each resolved to the factory commit or the target repo's override that ran; an agent list that differs is flagged, and the agent's own list is used only when the transcript can't be read
8. **Deterministic steps act on the outcome.** The agent never touches labels. The entrypoint's route mode (`src/implementer/route.ts`, in the "Check the outcome" step after the agent step, without a token) checks the outcome file against the task contract and decides the run's **route**: `done`, `needs-human`, `checks-changed`, `merge-conflict` (a finish only), or a failed run that names every rule it broke. The dry run calls the same module.
   - **`done`:**
     - Check that `pr-body.md` contains `Closes #<n>` and the headings **Summary**, **Evidence** and **Merge Danger**, that the agent is still on the ticket's branch, made at least one commit, and committed nothing under `.github/workflows/`, `.github/actions/factory-setup/`, `.factory-run/` or `.factory-out/`. If anything fails, the run counts as failed. Uncommitted changes are a warning: they are never pushed.
     - Check that the PR leaves `CLAUDE.md`'s `## Checks` section as the default branch has it, across the whole PR, not just this run's commits. If it differs, set `agent:needs-human` with the section diff and the run link, and push nothing: a retry can't pass until the change lands on the default branch or leaves the PR, whoever made it. A sub-ticket is compared with the default branch too, not its integration branch. Since that branch isn't synced while building, an owner who changes `## Checks` on the default branch mid-spec sends every later sub-ticket back as `checks-changed`.
     - Push, then open or update the PR as `claude[bot]` into the PR target (the default branch, or a sub-ticket's integration branch), ready for review (not draft), titled with the ticket title, with the run link appended. A sub-PR's `Closes #<n>` doesn't close its sub-ticket, since GitHub closes only on merges into the default branch.
     - Set `agent:in-review`.
   - **`needs-human`:** post the agent's comment with the run link, and set `agent:needs-human`. No PR.
   - **No outcome file**, an unreadable one, an unknown outcome, a `done` without a ticket class, or a `needs-human` without a comment: the run counts as failed.
9. **Always** (`if: always()`, once a ticket is claimed): upload the Langfuse trace and the transcript artifact, then write the job summary ([§11](#11-observability)). These run after a failed, timed-out or cancelled agent step, because the agent step's timeout (40 min) is shorter than the job's (45 min); see [§13](#13-verify-while-building) item 16 for the limit of that margin. A run that broke reads as outcome `failed` there.
10. **Chain** after `done` or `needs-human` only ([§10](#10-brakes)), including a hand-back for a changed `## Checks` section but not a pre-flight hand-back, which spent no tokens and claimed nothing. The run fires `workflow_dispatch` on the stub that started it, with no inputs (`scripts/implementer/should-chain` decides; `scripts/implementer/chain` asks the pick and dispatches, for this job and the `decompose` job). A failed dispatch doesn't fail the run; the backstop picks the queue up. The job summary records the day's run count and whether the run chained.

**Stop** (outcome `needs-human`, no PR) when:

- an open behaviour or product decision isn't made by the ticket, or an ADR-worthy decision isn't in the thread
- the ticket's premise is wrong: already done, or contradicts the code, another ticket or an ADR
- the ticket isn't actionable: can't reproduce, no acceptance criteria, or fits no class
- the work is bigger than one PR (suggest a split)
- it needs secrets, accounts or network the runner lacks
- checks are already red on its base
- its own change won't go green (say what it tried)
- passing would need weaker checks: skipping tests, loosening lint, editing CI
- the change touches `.github/workflows/`

**PR body** = the upstream `pr` template plus `Closes #<n>`, rewritten in full on every run:

- **Summary:** the smallest visual (pseudocode, a call tree, a diff sketch or Mermaid).
- **Evidence:** something the run actually produced.
  - Bug fix: the test or repro that failed before and passes after, with both outputs.
  - Behaviour change: an example input with its output before and after.
  - UI: screenshots as a run artifact, only if `CLAUDE.md` says how to take them; otherwise a written description, marked as such.
  - Refactor: "no behaviour change", with the checks as proof.
- **Merge Danger:** one-way or two-way door, and the blast radius. It must declare any security-sensitive code, new dependency, breaking change, migration or new/superseded ADR.
- Unrelated issues the agent noticed go in the job summary, not the PR, and are not fixed.

**Reads:** the ticket thread, the PR and its review comments, for a sub-ticket its spec's thread and its blockers' merged PRs, and the target repo (code, `CLAUDE.md`, standards file, `GLOSSARY.md`, `docs/adr/`, its skills).
**Writes:** ticket labels and comments (and `agent:ready` on a Building spec's unlabelled sub-tickets), the `agent/issue-<n>` branch, a spec's `agent/spec-<s>` branch when missing, the PR, and optionally `GLOSSARY.md` and ADRs.
**Checks:** the agent runs `## Checks`. The target repo's **own PR CI is the deterministic gate**. There's no `check-command` input, and nothing depends on git hooks.
**Dry run:** `tsx src/implementer/main.ts --dry-run --repo <local clone> [--ticket <n>]` prints what the pick would choose (the workflow's module), with its base and PR target and the sub-tickets it would ready, and builds that ticket, or ticket `<n>` when given (as a plain ticket, unless it is the pick), on the owner's Mac under `seatbelt()` (macOS 14 or later), in a scratch clone, from the base or the ticket's open PR. A missing integration branch is read as the default branch's tip, which the run would cut it from. It reads GitHub under the owner's `gh` login and writes nothing: no claim, push, PR or comment. It prints the route the workflow would take (with every broken rule), the commits and the PR body.

### Finishing a spec

When every sub-ticket of a Building spec is closed, the spec is delivered as one PR from its integration branch to the default branch ([#82](https://github.com/the-kwisatz-haderach/sw-factory/issues/82)). It is an implementer run like any other: the same triggers, concurrency group, daily cap (its claim counts), chaining and failure follow-up.

- **Pick:** the pick answers *finish spec N* (`KIND=finish`) for a Building spec whose `sub_issues_summary` shows every sub-issue closed, **ahead of any Ready ticket**, oldest spec first. Not while a PR from `agent/spec-<n>` in the repo itself is open (the pick and chain steps read the open PRs too), so a spec isn't finished twice. The run's ticket is the spec, its branch and base the integration branch, its PR target the default branch.
- **Claim:** `agent:spec` → `agent:in-progress`. Pre-flight's hand-back, the failure follow-up's comment and the usage-limit re-queue use the label the run was claimed from (`QUEUE_LABEL`), so a usage-limited finish goes back to `agent:spec`.
- **Merge:** the checkout is the integration branch with full history (`fetch-depth: 0`). Before the session, the entrypoint merges `origin/<default>` into it as `claude[bot]`: a merge commit, or nothing if it is up to date. `BASE_SHA` is the branch after the merge, so the route judges only the agent's commits, not the default branch's own changes (its `.github/workflows/` included).
- **Conflict:** the merge is aborted, the conflicting files go to `$RUNNER_TEMP/merge-conflicts.txt`, and no session runs. The route is `merge-conflict`: the spec goes to `agent:needs-human` with the files listed and the run link, and nothing is pushed. The run chains, as after any hand-back. The owner merges the default branch in by hand and re-adds `agent:spec`. Resolving conflicts with an agent is out of scope.
- **Session:** the prompt's Spec line says the run is finishing the spec; the skill's **Finishing a spec** section replaces the build steps. The agent reads `ticket.md` (the spec's thread) and `sub-tickets.md` (each sub-ticket's PR merged into the integration branch), runs `## Checks`, commits only what reconciling with the default branch needs, records the class of the spec's main ask, and writes `pr-body.md` with `factory:pr` for the whole spec.
- **Route:** the usual `done` rules, with the spec as the ticket: `Closes #<spec>`, the three headings, still on `agent/spec-<n>`, no forbidden paths, `## Checks` as on the default branch. A finish that opens the PR may make no commits, since the integration branch already holds the work; a finish continuing the PR must commit.
- **Push and PR:** a plain push of `agent/spec-<n>`, a fast-forward of the integration branch. The leftover-branch delete only ever touches `agent/issue-<n>`, never an integration branch. The PR goes into the default branch, titled with the spec's title, and the spec moves to `agent:in-review`.
- **Review and rework:** review takes `agent/spec-*` heads as it takes `agent/issue-*` ones ([§8](#8-task-automated-review)). A fail sends the spec to `agent:ready` with a rework dispatch; the pick reads a Ready issue whose sub-issues are all closed and whose own PR from `agent/spec-<n>` is open as a spec sent back, and finishes it again (`queue` `agent:ready`) on `agent/spec-<n>`, continuing its PR, in the Ready queue by age. Without that PR it is a plain ticket that happens to have closed sub-issues, and is built as one. Rework rounds are counted since the owner last added `agent:ready`, which they never did on a spec, so from the spec PR's first fail; the cap of 2 holds.
- **Closed unmerged:** the hand-back moves the spec to `agent:needs-human`, saying that re-adding `agent:spec` finishes it again from its integration branch. Its sub-tickets stay closed.
- **Dry run:** when the pick says *finish*, the dry run prints `Pick: finish spec #<n> on agent/spec-<n>, PR into <default>`, merges the default branch into the integration branch in its scratch clone, and prints `merge-conflict` with the files, or runs the finishing session and prints the route, the PR base and `Closes #<n>`. A missing integration branch stops it.

### 3. What does it trigger next?

- Opening or pushing to the PR as `claude[bot]` starts **automated review** and the target repo's PR CI.
- After `done` or `needs-human`: the next implementer run, by chaining.

### 4. Where does a human re-enter?

- A ticket in `agent:needs-human`, or the review of the PR.
- Either way, the owner comments and re-adds `agent:ready` **on the ticket**. Re-adding it to a ticket with an open PR doubles as "rework on request".

### 5. What stops two runs doing the same work?

- One **per-repo implementer concurrency group**: one run in flight, at most one pending.
- The **label-swap claim**: a run that finds no `agent:ready` exits.
- The **fixed branch name** per ticket.

### Failure behaviour

- A separate follow-up job (`needs: implement`, `if: failure() || cancelled()`, 5 min timeout) sets `agent:failed` and comments the run link. It must be a separate job, because a timed-out or cancelled job skips `failure()` steps.
- An **expired or revoked token** (`authentication_failed`) gets the distinct comment "rotate the Claude token".
- **No partial work is pushed.** A retry starts from the existing PR branch if there is one, otherwise from its base, replacing any leftover branch only once it has work to push.
- A **usage limit** is not a failure: the ticket is re-queued ([§10](#10-brakes)).

## 8. Task: automated review

Decided in [#11](https://github.com/the-kwisatz-haderach/sw-factory/issues/11) and amended by [#17](https://github.com/the-kwisatz-haderach/sw-factory/issues/17) and [#19](https://github.com/the-kwisatz-haderach/sw-factory/issues/19).

### 1. What triggers it?

- A PR from an `agent/issue-*` branch, or a finished spec's PR from its integration branch `agent/spec-*` ([§7](#finishing-a-spec)), is `opened` or `synchronize`d by an allowlisted actor: `claude[bot]`, or the owner pushing a fix by hand. A spec's PR names the spec as its ticket (`Closes #<spec>`, else the branch's number).
- The **daily backstop** (`schedule`) re-runs review for open agent PRs whose head SHA has no `factory/review` `success` or `failure`, i.e. the status is missing or `error`.
  - **Built ([#31](https://github.com/the-kwisatz-haderach/sw-factory/issues/31)):** a `backstop` job lists the open PRs (`scripts/review/agent-prs`: open, from an `agent/issue-*` or `agent/spec-*` branch of the repo itself), keeps the heads `scripts/review/ruled` finds no verdict on, and dispatches the stub once per PR with only the `pr` input, by `github-actions[bot]`. Each dispatch is a review run of its own, shaped like a push's, reviewing the PR's head at that moment. A head whose status can't be read is left for the next night (fail-closed), and the review run checks the status again.
- Not in v1: reviewing the owner's own hand-written PRs, or a review-request label.

### 2. What does it do, and which services does it read and write?

- **Skips** a head SHA that `factory/review` has already ruled on (`success` or `failure`).
- **Reads cold:**
  - the diff
  - the ticket (`Closes #<n>`)
  - the target repo's documented coding standards (`CODING_STANDARDS.md` / `CONTRIBUTING.md`)
  - the PR body's **Evidence** and **Merge Danger**
- `factory:review` runs two axes as parallel sub-agents, plus the smell baseline:
  - **Standards:** the standards file(s) + `domain-modeling` + `codebase-design`
  - **Spec:** the ticket + Evidence
- **Runs in a sandbox** ([#43](https://github.com/the-kwisatz-haderach/sw-factory/issues/43)): the review job's `Review` step runs `src/review/main.ts`. It prepares the run directory, `.factory-run/` (`ticket.md`, `pr-body.md`, `diff.patch`), from the base branch's `.claude/`, `CLAUDE.md` and standards (`scripts/review/restore-base-config`). Then it runs `claude --print` in `bwrap()` (§4 What the agent can reach), with one iteration and the `head` branch strategy, and aborts the session 12 min after the entrypoint started. Tools not in `src/review/session.ts`'s list are denied (`dontAsk`). The agent writes `review.json` and `outcome.json` to `.factory-out/`, since `.factory-run/` is read-only. The CLI's stream-json output becomes the transcript array the readers already take (`src/transcript.ts`). A message without a timestamp is stamped with its arrival time, which the Langfuse spans need.
- **Dry run:** `tsx src/review/main.ts --dry-run --repo <local clone> --pr <n>` reviews a PR on the owner's Mac under `seatbelt()` (macOS 14 or later). It works in a scratch worktree, uses the owner's `gh` login for reads only, and prints the verdict and review instead of posting them.
- **Model: Opus**, pinned in `src/review/session.ts` with `--model claude-opus-5-5`. On the action's default model (Sonnet) the review skipped both sub-agents and reviewed alone (run 45662633304 on the test target repo); on Opus it ran both in parallel, with the Standards axis loading `codebase-design` and `domain-modeling` (run 45667656942), at about four times the usage ([#29](https://github.com/the-kwisatz-haderach/sw-factory/issues/29)).
- **Fails** on any of:
  - the change doesn't do what the ticket asks
  - a correctness bug
  - a violated **documented coding standard**
  - missing or fake Evidence
- Never a fail, only comments:
  - style nits and suggestions
  - smell-baseline findings
  - disagreement with Merge Danger (review judges risk from the diff)
  - glossary inconsistency, unless the standards file makes it a rule
- An ADR that departs from the ticket thread **is** a fail.
- **Writes** one `claude[bot]` *comment* review with inline comments. A GitHub App can't approve or request changes on a PR it authored.
- Never pushes code and never runs checks. PR CI stays the deterministic gate, and review runs **in parallel** with PR CI without reading its results.
- **Review verdict:**
  - The agent writes an outcome file, `pass` or `fail`.
  - A deterministic step sets the commit status **`factory/review`** (`success`/`failure`) on the head SHA with `GITHUB_TOKEN`, linking to the review.
  - The job succeeds either way, so a red job only ever means the run broke.
- **Always** (`if: always()`, once the head SHA is to be reviewed): upload the transcript artifact, then write the job summary ([§11](#11-observability)), after a failed agent step too (agent step 12 min, job 15 min; [§13](#13-verify-while-building) item 16). The summary shows the review verdict the post job will set, or `failed`.

### 3. What does it trigger next?

- **Pass** on a PR into the default branch: nothing. The ticket stays `agent:in-review` and waits for human review. There's no auto-merge into the default branch.
- **Pass** on a **sub-PR**, one into a spec's integration branch `agent/spec-<n>` ([ADR 0002](adr/0002-sub-prs-merge-into-the-integration-branch.md)): the factory merges it, closes its sub-ticket and chains. The target repo's PR CI isn't awaited.
  - **Built ([#81](https://github.com/the-kwisatz-haderach/sw-factory/issues/81)):** a `merge` job in `review.yml` runs after `post` sets `success`, one per PR at a time. `scripts/review/merge-skip` decides: it acts only on a `pass` on a PR still open at the reviewed head, from an `agent/issue-*` branch of the repo itself into `agent/spec-<n>`, whose ticket is open and a sub-issue of spec `<n>`. Every PR into the default branch, the spec's own among them, is left to the owner. The job then, in order: merges the PR with a merge commit at the reviewed head's SHA (`PUT pulls/<n>/merge` with `sha`, so a later push can't merge unreviewed); closes the sub-ticket as completed, with a comment linking the merge commit and the run, and removes `agent:in-review` (a sub-PR's `Closes #<n>` closes nothing on a merge into a non-default branch); and dispatches the stub with **no inputs**, which only the implementer's chaining takes. A refused merge (a conflict, or a repo setting such as merge commits not allowed) closes and dispatches nothing: the sub-ticket goes to `agent:needs-human` with a comment, and the run fails. The comment says how to get it merged: for a conflict, merge the base into the PR branch and push, which starts a new review; for a setting, fix it and re-add `agent:ready`, and the implementer merges the passed PR without an agent run ([§7](#7-task-implementer) step 6). The merge and the ticket's moves are `scripts/review/merge-sub-pr`, shared by both. A failed dispatch fails the run and leaves the next build to the daily backstop. The merge, close and label writes use `GITHUB_TOKEN`, so start no runs: no review, and no handback.
- **Fail:** rework, which is **not a separate task**.
  - A step swaps the ticket's label to `agent:ready` (`github-actions[bot]`) and fires the implementer through `workflow_dispatch` with ticket, PR and round. Label writes start no runs, but `workflow_dispatch` does.
  - The implementer continues the PR branch and reads the review comments. Its push starts a new review.
- **Rework cap:** 2 automatic rounds, counted as `factory/review` failures since the **owner** last added `agent:ready`. The workflow's own label writes come from `github-actions[bot]` and don't count as the owner's. On the 3rd fail, the ticket goes to `agent:needs-human` with a comment instead.
- **Built ([#30](https://github.com/the-kwisatz-haderach/sw-factory/issues/30)):** a `rework` job in `review.yml` runs after `post` sets `failure`. It reads the ticket's issue events and the `factory/review` statuses of every commit on the PR, and `scripts/review/rework-round` counts the failures since the last `agent:ready` added by an allowlisted login that isn't a bot (the cap, `REWORK_CAP`, is 2). The owner is whoever may trigger the implementer; review can't read the implementer's allowlist, so the two workflows' defaults are kept equal by a test, and a stub that overrides one must override both. Within the cap it swaps `agent:in-review` → `agent:ready` and dispatches the stub with `ticket`, `pr` and `round`; past it, it comments with the latest review and the run link and sets `agent:needs-human`. A failed dispatch leaves the ticket `agent:ready` for the daily backstop, with a comment saying so, and fails the run. It acts only on a fail on a PR still open, at its current head, and a ticket still `agent:in-review` (`scripts/review/rework-skip`), one rework per PR at a time: a closed PR's ticket is left to the `handback` job ([§5](#5-ticket-states)) or closed by the merge, a newer push gets its own review, and a ticket a human or a run has moved on is left alone ([#41](https://github.com/the-kwisatz-haderach/sw-factory/issues/41)). A PR closed after that check, before the rework run claims the ticket, is not caught: the run starts afresh from the default branch. The rework run is an ordinary implementer run: it takes the ticket the pick chooses and continues that ticket's open PR, and its job summary records the round when that ticket is the one sent back.

### 4. Where does a human re-enter?

- Human review of a PR into the default branch, or a ticket in `agent:needs-human` after the cap or a refused sub-PR merge.
- The way back in is re-adding `agent:ready` on the ticket, which **resets the rework cap**.
- The owner pushing to the PR branch also starts a review.

### 5. What stops two runs doing the same work?

- A **per-PR concurrency group** `review-<pr>`, separate from the implementer's group, with `cancel-in-progress` for pushes only. A new push cancels a stale review, and reviews never cancel or get cancelled by implementer runs.
- The **ruled-SHA skip**, so a re-delivered event, a re-run or the backstop never reviews the same commit twice.
- A backstop review doesn't cancel a running review of the same PR (`cancel-in-progress` only for pushes): it waits behind it, and that review's verdict then makes it skip. A push still cancels a running backstop review. A group holds at most one pending run whatever `cancel-in-progress` says, so a backstop dispatch replaces a pending push review: that run's `report-failure` sets `error`, and the backstop reviews the same current head, whose verdict replaces it.

### Failure behaviour

- A follow-up job, `report-failure` (`needs: [review, post]`, `if: failure() || cancelled()`, 5 min timeout), sets `factory/review` to **`error`** with a link to the run. The ticket stays `agent:in-review`. The next push or backstop re-reviews.
- It never replaces a verdict: if the head SHA already has `success` or `failure` (another run ruled on it first), it leaves it.
- A **usage limit** sets `error` with "usage limit" in the description; any other break says "review run broke".
- A run that broke before it knew its head SHA (a backstop dispatch whose PR couldn't be read) marks nothing; the next backstop finds the head unruled.

## 8a. Task: architecture scan

Decided in [#49](https://github.com/the-kwisatz-haderach/sw-factory/issues/49); built in [#50](https://github.com/the-kwisatz-haderach/sw-factory/issues/50)–[#53](https://github.com/the-kwisatz-haderach/sw-factory/issues/53). Numbered 8a so the sections after it keep their numbers.

### 1. What triggers it?

- The stub's second cron, `0 3 */2 * *`: every other day at 03:00 UTC, away from the 02:00 backstop. The day-of-month step means two days running after a 31-day month, which is accepted.
- `workflow_dispatch` of the stub by a human with no inputs, to scan right after a big change. A dispatch with no inputs by `github-actions[bot]` is the implementer's chaining; the scan job ignores it, and the implementer ignores a human's. Neither takes a dispatch with `task: explore`, by a human or by `github-actions[bot]`: that one is explore's.
- **Built ([#52](https://github.com/the-kwisatz-haderach/sw-factory/issues/52)):** the stub's `architecture-scan` job calls `.github/workflows/architecture-scan.yml`. The implementer's gate and review's backstop refuse the scan's cron, and the implementer's concurrency group takes an input-less dispatch only from `github-actions[bot]`, so a scan never takes its pending slot. `scripts/test/architecture-scan-routing-contract.test.sh` pins the cron and the dispatch split on every side.
- Opting out is deleting the job from the stub ([`docs/opt-in.md`](opt-in.md)); there is no variable or other switch. `scripts/opt-in-stub-state` tells `scripts/opt-in` that such a stub is current, so opt-in never offers to put the job back.

### 2. What does it do, and which services does it read and write?

- **Gate first:** `scripts/architecture-scan/gate` asks GitHub for the open issues carrying `architecture-candidate`, in any `agent:` state or none, and `gate-decide` decides on them. If one does, the run ends successfully before the agent session, in about a minute, so at most two candidates are ever open. A gate that can't read the issues fails the run.
- **Prep, on the runner:** the default branch, checked out with full history (for the hot spots) and no persisted credentials, since the agent can read the whole checkout, `.git/config` included. The entrypoint, `src/architecture-scan/main.ts`, reads the titles and closing reasons of the last 20 closed `architecture-candidate` issues with the job's `GITHUB_TOKEN` and puts them in the prompt.
- **Session:** `/factory:architecture-scan` in `bwrap()` on Opus 5.5 (`claude-opus-5-5`), with the factory plugin and `system.md`. The checkout is read-only; the only writable path is an output directory outside it. The task skill calls `factory:improve-codebase-architecture`, which writes a ranked candidates file, `candidates.json`. The agent has no git-host or ticket-tracker credentials (ADR 0001) and commits nothing.
- **Plan, in the entrypoint:** `src/architecture-scan/plan.ts` validates the whole file, drops `Speculative`, keeps the agent's order, caps at 2, and renders each body: the files, problem, solution, benefits, Mermaid before/after, strength, any ADR conflict, and "Open questions to grill". A missing or malformed file fails the run. The plan goes to `$RUNNER_TEMP/planned-issues.json`.
- **File, in the workflow:** `scripts/architecture-scan/to-file` checks the plan, refusing any labels but exactly `architecture-candidate` and `agent:needs-human`, and the workflow step files the planned issues in order with `GITHUB_TOKEN`. The step creates the `architecture-candidate` label first if the repo lacks it (opt-in creates only the `agent:` ones). It logs and summarises the count only; a scan with nothing worth filing succeeds with 0 issues and says so.
- **Always** (`if: always()`, once the gate let the scan through): the usage-limit check, the transcript artifact (`scripts/run-report` digests it), a Langfuse trace in no session (a scan has no ticket), and the job summary ([§11](#11-observability)).

### 3. What does it trigger next?

- Nothing. Issues filed with `GITHUB_TOKEN` start no run ([§13](#13-verify-while-building) item 23), and `agent:needs-human` is no trigger anyway.

### 4. Where does a human re-enter?

- Each architecture candidate is in Needs human, the owner's move. The owner grills it locally with `factory:grill-candidate` ([§6](#local-skill-factorygrill-candidate)), which posts a "Grilling outcome" comment and offers to swap `agent:needs-human` for `agent:ready`. The implementer then builds it as a refactor.
- Closing a candidate (rejected, or done) frees the gate. The next scans are told its title and closing reason, so a rejected idea doesn't come straight back.

### 5. What stops two runs doing the same work?

- The gate: no scan while any candidate is open.
- A concurrency group, `factory-architecture-scan`, with no `cancel-in-progress`: a second scan waits for the first, then meets its candidates at the gate. Only the events that can pass the job's `if` share the group, so a skipped stub job never takes a pending scan's slot.

### Failure behaviour

- There is no ticket, so no failure follow-up job and no labelling. A broken, timed-out or usage-limited scan leaves a red run and nothing on GitHub; the job summary names a usage limit as such. There's no re-queue: the next scheduled scan is the retry.
- The usage-limit check runs before the filing step and fails the job, so a usage-limited scan files nothing.

## 8b. Task: explore

Decided in [#67](https://github.com/the-kwisatz-haderach/sw-factory/issues/67); the tracer bullet built in [#69](https://github.com/the-kwisatz-haderach/sw-factory/issues/69). It has the architecture scan's shape ([ADR 0001](adr/0001-sandboxed-agent-session-and-ts-entrypoint.md)): a sandboxed session that can't reach GitHub writes a structured file, the entrypoint checks it and plans the writes, and a workflow step makes them.

### 1. What triggers it?

- An allowlisted human adds `agent:explore` to an issue: the ticket is **Exploring**. Another label, a bot, an actor off the allowlist (the implementer's default without its bots, which the gate refuses anyway) or a PR starts nothing; the implementer's gate takes only `agent:ready`.
- The stub's 02:00 backstop cron (`0 2 * * *`, the implementer's and review's backstop too), so tickets left after a usage limit or a missed trigger still get explored. With no Exploring ticket it ends at the batch, before any agent session. The scan's cron starts no explore run.
- A stub dispatch with `task: explore` by `github-actions[bot]`: explore's own chaining (below). The implementer and the scan skip it, in their gates and their groups, and review takes only a dispatch with a PR. A human's `task: explore` dispatch starts nothing.
- Nothing else. The stub's `explore` job calls `.github/workflows/explore.yml`. `scripts/test/explore-routing-contract.test.sh` pins the three triggers in the gate and the concurrency group, that neither the label nor the dispatch starts the implementer, review or the scan, the chaining step and the stub job.

### 2. What does it do, and which services does it read and write?

- **Batch first:** the entrypoint's `--batch` mode (`src/explore/prepare.ts`) lists the open `agent:explore` issues, oldest first, at most 5, and splits out every one labelled `architecture-candidate`, which doesn't count toward the 5. None left to explore (a run queued behind another took them) ends the run successfully, after any hand-backs, before the sandbox is set up.
- **Claim, in the workflow:** each batched ticket swaps `agent:explore` for `agent:in-progress` with `GITHUB_TOKEN`, before the session, so a run queued behind this one doesn't explore it again. The step isn't named like the implementer's claim, so explore stays out of `DAILY_CAP`.
- **Candidates handed back, in the workflow:** an architecture candidate has its own path, `factory:grill-candidate` ([§6](#local-skill-factorygrill-candidate)), so explore never judges one. Each split-out candidate swaps `agent:explore` for `agent:needs-human` straight away, with a comment pointing to `/factory:grill-candidate <n>`, whatever the batch's session does. The comment comes from the entrypoint's `--hand-backs` mode (`src/explore/plan.ts`), and `scripts/explore/to-apply` allows that move only for a split-out candidate. A run whose only work is this hand-back is still recorded: a job summary and a trace attempt, with no transcript.
- **Prep, on the runner:** the default branch, with full history and no persisted credentials. The entrypoint, `src/explore/main.ts`, reads each batched ticket's whole thread with the job's `GITHUB_TOKEN` (`scripts/ticket-thread`), earlier "Exploration finding" comments and the owner's answers included, and every open ticket's number and title, and puts them in the prompt, so duplicates are judged against the whole backlog and not just the batch.
- **Session:** `/factory:explore` in `bwrap()` on Opus 5.5, with the factory plugin and `system.md`. The checkout is read-only; the only writable path is an output directory outside it. The agent has no git-host or tracker credentials and commits nothing. The task skill calls no other skill, and `src/explore/session.ts` allows no Skill tool and no sub-agents: reading, read-only git and `Write` only. It it reads the code, `GLOSSARY.md` and `docs/adr/`, and writes one **finding** per ticket to `findings.json`: `ticket`, `merit` (`yes`, `no` or `unclear`), `ticketClass` (one of the implementer's, or null), the six easy-call conditions (`oneClass`, `nameableChange`, `noAdrDecision`, `noUnaskedChanges`, `noBusinessRule`, `noOpenQuestions`), each `{met, reason}`; `noBusinessRule` fails on any change to what customers pay, what users may do or receive, or what they are promised, even when the ticket names the exact value, so the owner confirms it ([#75](https://github.com/the-kwisatz-haderach/sw-factory/issues/75)), `duplicateOf`, `touches`, `proposedChange`, `acceptanceCheck`, `questions` (each with a recommended answer) and `recommendation`. It never claims to have reproduced anything.
- **Plan, in the entrypoint:** `src/explore/plan.ts` is the one place routing lives. Every batched ticket must appear exactly once. Each recommendation's rules (when it is allowed, the comment's headline, the label it moves to) sit in one map there. `ready` is allowed only with `merit: yes`, a ticket class, all six conditions met, no `duplicateOf` and no questions; every other recommendation needs at least one question with a recommended answer, so a finding that isn't an easy call always states its reason. `decide` needs nothing more. Two recommend a close to the owner: `close-not-planned` (**no merit**) only with `merit` other than `yes`, its reason stated in `proposedChange`; `close-duplicate` only with a `duplicateOf`. Any `duplicateOf` must name an open ticket other than the ticket itself, checked against the open-ticket list the prep read. Anything else, a malformed or missing file included, refuses the whole file, listing every problem, and fails the run. Per ticket it renders one "Exploration finding" comment and plans one move: `agent:in-progress` → `agent:ready` for an **easy call**, → `agent:needs-human` otherwise, where a recommended close says so in the comment's headline. It never plans a close: the owner closes the ticket, or says why it stays and re-adds `agent:explore` ([#70](https://github.com/the-kwisatz-haderach/sw-factory/issues/70)).
- **Writes, in the workflow:** `scripts/explore/to-apply` refuses any write but a non-empty comment and one of those two moves on a claimed ticket, or the hand-back move on a split-out candidate, at most one per ticket, before a single one is made. `scripts/explore/apply` then posts each comment and moves the label, in that order, with `GITHUB_TOKEN`; the hand-back step and `report-failure` make their writes through it too. The ticket body is never edited, and the factory never closes a ticket.
- **Always** (once there was a batch): the usage-limit check, the transcript artifact, one Langfuse trace in no session with the batch's ticket numbers as its `tickets` attribute, and the job summary ([§11](#11-observability)). A run with only architecture candidates to hand back gets the job summary and the trace step too; with no session it has no transcript, so the trace reads "not traced (no transcript)".

### 3. What does it trigger next?

- **The next explore run, while Exploring tickets remain.** After the findings are posted, a step lists the Exploring tickets left (`--batch`) and `scripts/explore/should-chain` decides: chain only after a clean run, one that posted its findings and didn't hit the usage limit, with a ticket left. It then dispatches the stub with `task: explore`, with `GITHUB_TOKEN`, whose dispatches start runs ([§13](#13-verify-while-building) item 6). A failed, cancelled or usage-limited run never chains: the step runs only when every step before it succeeded. A failed dispatch doesn't fail the run; the 02:00 backstop picks up what is left. The job summary says whether it chained, and why. `scripts/test/explore-should-chain.test.sh` covers the decision.
- No implementer run. A ticket moved to `agent:ready` with `GITHUB_TOKEN` starts no implementer run ([§13](#13-verify-while-building)); it waits for the implementer's chaining or the 02:00 backstop.

### 4. Where does a human re-enter?

- A ticket in Needs human carries its finding's questions, each with a recommended answer. The owner answers in the thread, then adds `agent:ready` to build it, or re-adds `agent:explore` to explore it again: the next run reads the earlier finding and the answers.
- A finding that recommends a close (a duplicate of #N, or no merit) leaves the closing to the owner: close it as a duplicate or as not planned, or say why it stays and re-add `agent:explore`.
- A handed-back architecture candidate is grilled locally with `/factory:grill-candidate`, as any candidate is.
- The implementer reads a finding as thread context only; it still classifies the ticket itself.

### 5. What stops two runs doing the same work?

- The claim: a batched ticket is `agent:in-progress`, not `agent:explore`, so the next run's batch skips it.
- A concurrency group, `factory-explore`, with no `cancel-in-progress`: a second run waits for the first. Only the events that can pass the job's `if` (the label added by an allowlisted human, the 02:00 cron and the bot's `task: explore` dispatch) share the group, so a bot's label or one added by someone off the allowlist can't take the slot; a chained run queued behind a labelled one finds the tickets the first claimed already moved on.

### Failure behaviour

- A run that breaks after the claim (a failed step, a timeout, a cancel, an expired token, a findings file the entrypoint refused) posts nothing more. A separate follow-up job, `report-failure` (`needs: explore`, `if: failure() || cancelled()` and a claimed batch, 5 min timeout), moves each claimed ticket still open and `agent:in-progress` to `agent:failed`, with a comment and the run link saying to re-add `agent:explore` to retry. The claim step records the batch as a job output before its first edit, so a run that broke before claiming lands nowhere.
- A ticket that already moved on (its finding posted before the break, or a human moved or closed it) is left alone. `scripts/explore/after-failure` decides, from each claimed ticket's state and labels; `scripts/test/explore-after-failure.test.sh` covers it and pins the job's condition.
- A **usage limit** is not a failure: the batch goes back to Exploring ([§10](#10-brakes)).

## 8c. Task: decompose

Decided in [#77](https://github.com/the-kwisatz-haderach/sw-factory/issues/77); built in [#83](https://github.com/the-kwisatz-haderach/sw-factory/issues/83). It has explore's shape ([ADR 0001](adr/0001-sandboxed-agent-session-and-ts-entrypoint.md)): a sandboxed session that can't reach GitHub writes a structured file, the entrypoint checks it whole and plans the writes, and a workflow step makes them. It slices a **Building** spec that has no sub-tickets into at most 12, with no human in between, so building starts straight after.

### 1. What triggers it?

- The implementer's pick ([§7](#7-task-implementer) step 2): a Building spec (`agent:spec`) with no sub-issues, open or closed, answers *decompose spec N*, ahead of every Ready ticket. So whatever starts an implementer run can start it: an allowlisted human adding `agent:spec` (the usual way), the 02:00 backstop, or chaining.
- Nothing else. A spec with sub-issues is never decomposed again, whether the owner filed them with `/to-tickets` or an earlier decompose did: the pick builds them instead.

### 2. What does it do, and which services does it read and write?

- **Claim, in the implement job:** the pick step sets `DECOMPOSE` and the job outputs `spec` and `runs_today`; the `Claim the ticket` step swaps the spec's `agent:spec` for `agent:in-progress` (`GITHUB_TOKEN`). Pre-flight and every build step are skipped. The claim is in the step `runs-today` counts, so a decompose run counts in the daily cap.
- **The `decompose` job** (`needs: implement`, `if` the job output `spec` is set, in `.github/workflows/implementer.yml`): the default branch with full history and no persisted credentials. The entrypoint, `src/decompose/main.ts`, reads the spec's whole thread (`scripts/ticket-thread`; an earlier "Not decomposed" question and the owner's answer included) and every other open ticket's number and title, with the job's `GITHUB_TOKEN`, and puts them in the prompt.
- **Session:** `/factory:decompose` in `bwrap()` on Opus 5.5, with the factory plugin and `system.md`, the checkout read-only and only an output directory outside it writable; reading, read-only git and `Write` only (`src/decompose/session.ts`), no Skill tool, no sub-agents, no GitHub credentials. It reads the code, `GLOSSARY.md` and `docs/adr/`, and writes `tickets.json`: either `tickets`, each a `title`, a `body` (what to build and acceptance criteria) and `blockedBy` (1-based positions of earlier tickets), or `needsHuman`, one question with a recommended answer. It stops with `needsHuman` on the implementer's Stop rules rewritten for a spec (an open product decision, an ADR-worthy decision the spec doesn't make, a premise contradicting the code or an ADR, already done or duplicated) and when the spec needs more than 12 tickets ("split the spec").
- **Plan, in the entrypoint:** `src/decompose/plan.ts` checks the file whole. More than 12 tickets, none, a blocker that isn't an earlier ticket (forward, self, out of range or repeated), a missing or empty title or body, a title longer than 256 characters or spanning lines, an unknown key, both or neither of `tickets` and `needsHuman`, or a file that isn't JSON each refuse every write, listing every problem, and fail the run. Otherwise it plans, in the file's order, each ticket with `## Parent #<spec>` above its body, then a comment on the spec ("Decomposed", listing the tickets) and the spec's move `agent:in-progress` → `agent:spec`; or, for `needsHuman`, no tickets, the question as a "Not decomposed" comment and the move → `agent:needs-human`. The plan goes to `$RUNNER_TEMP/decompose-plan.json`.
- **Writes, in the workflow:** after the usage-limit check, `scripts/decompose/file` makes them with `GITHUB_TOKEN`, per ticket: create the issue (`POST /issues`, keeping its database id and number), make it a sub-issue of the spec (`POST /issues/<spec>/sub_issues`, `sub_issue_id`), add a `blocked_by` edge to each blocker (`POST /issues/<n>/dependencies/blocked_by`, `issue_id`, the blocker's database id), and label it `agent:ready` **last**, so the pick never sees a Ready ticket that isn't yet linked to its spec and blockers. Then the spec's comment and label move. The first refused write stops the rest. Its last line, the summary, is what the job summary and the trace read.
- **Always:** the transcript artifact (`decompose-transcript-<attempt>`, which `scripts/run-report` reads), one Langfuse trace in the spec's session, and the job summary, by `scripts/run-record ... decompose` ([§11](#11-observability)).

### 3. What does it trigger next?

- **Building, straight away.** After a filing, or a hand-back, the job's chain step runs the implement job's `scripts/implementer/chain`, which asks the pick again and lets `scripts/implementer/should-chain` decide, with the route `scripts/decompose/route` reads off the filing's summary line (`done` for a filing, `needs-human` for a hand-back): it dispatches the stub while the cap leaves room and the pick has a job. The filed tickets are Ready and the spec is Building, so the next run builds the frontier. A failed, cancelled or usage-limited run never chains.

### 4. Where does a human re-enter?

- A spec in Needs human carries decompose's question. The owner answers in the spec or a comment, then re-adds `agent:spec`: the next decompose reads the answer. Or the owner slices it by hand (`/to-tickets`) and re-adds `agent:spec`, and the pick builds those instead.
- A spec in Failed: re-add `agent:spec`.
- Filed sub-tickets are ordinary tickets from then on ([§7](#7-task-implementer)).

### 5. What stops two runs doing the same work?

- The claim: a spec being decomposed is `agent:in-progress`, not `agent:spec`, so no other pick decomposes it, and its sub-issues, once filed, keep any later pick from decomposing it again.
- The `decompose` job joins the implement job's concurrency group, `factory-implementer`, so no other implementer run starts while the spec is sliced.

### Failure behaviour

- A run that breaks after the claim (a failed step, a timeout, a cancel, an expired token, a tickets file the plan refused, a write GitHub refused) lands in `report-decompose-failure` (`needs: [implement, decompose]`, `if: failure() || cancelled()` and a claimed spec, 5 min): the spec moves to `agent:failed` with a comment and the run link, saying to re-add `agent:spec` to retry. `scripts/decompose/after-failure` decides the move.
- A `decompose` job **cancelled before its session ran** (replaced while pending in `factory-implementer`, [§13 item 28](#13-verify-while-building)) filed nothing: `report-decompose-failure` puts the spec back to `agent:spec` with a comment, so the run that replaced it, a later chained run or the backstop decomposes it. The job's `session_started` output, set by a step just before the session, tells the two cancels apart.
- A refused file files nothing. A write GitHub refuses mid-filing leaves what was filed before it: fully linked sub-tickets labelled `agent:ready`, and at most one created but not yet labelled. The spec, Failed, isn't Building, so the pick builds none of them. On a retry the spec has sub-issues, so the pick builds them rather than decomposing again, and readies the unlabelled one, which may lack some of its blocking edges: check it before re-adding `agent:spec`.
- A **usage limit** is not a failure: nothing is filed, and the spec goes back to `agent:spec` with a comment, for the next backstop ([§10](#10-brakes)).

## 9. Bookkeeping jobs

These aren't tasks: no agent runs in them. They live in the **factory repo**, whose public-repo minutes are free, and log counts only, because the repo is public.

| Job | Trigger | Does | Token |
| --- | --- | --- | --- |
| Board sweep | hourly at :17 (`17 * * * *`), plus `workflow_dispatch`; the board lags the labels by up to an hour | Finds target repos by topic, adds every open issue to the board (`addProjectV2ItemById`, idempotent), sets Status from its `agent:` label (Triage when there's none; `agent:explore` is Exploring and `agent:spec` is Building, the two options added by hand once, [§5](#5-ticket-states)), and moves closed tickets to Done. It writes only what differs, so an unchanged backlog costs no writes. 5-minute timeout. | classic PAT |
| Rotation reminder | monthly (`41 7 1 * *`), plus `workflow_dispatch` | Opens a "Rotate credentials" issue at least 30 days before the shared expiry date ([§4](#4-identity-and-secrets)), unless one is open. 5-minute timeout. | `GITHUB_TOKEN` |

- **Why hourly:** the board is a view the owner checks a few times a day, not a trigger, so an hour's lag costs nothing. The sweep reads the whole backlog each time, and the classic PAT shares the owner's GraphQL rate limit, so it shouldn't run more often than it's needed. Scheduled runs in a public repo are disabled after 60 days without activity in it; re-enable the workflow if the board goes stale.
- **Built in** `.github/workflows/board-sweep.yml`, with the logic in `scripts/board/` (`plan` decides the writes, `sweep` talks to GitHub).
- **The reminder is built in** `.github/workflows/rotation-reminder.yml`, with the decision in `scripts/rotation/reminder`.

The board is a write-only view. `projects_v2_item` webhooks are org-only, so nothing triggers from it ([#6](https://github.com/the-kwisatz-haderach/sw-factory/issues/6)).

## 10. Brakes

Decided in [#19](https://github.com/the-kwisatz-haderach/sw-factory/issues/19), building on [#7](https://github.com/the-kwisatz-haderach/sw-factory/issues/7) and [#11](https://github.com/the-kwisatz-haderach/sw-factory/issues/11).

| Brake | Setting |
| --- | --- |
| Automated checks | `## Checks` run by the agent; the target repo's PR CI is the gate |
| Automated review | `factory/review` on every push to an agent PR |
| Human review | the owner reviews and merges every PR into the default branch; no auto-merge there. A sub-PR is merged into its spec's integration branch on a review pass ([ADR 0002](adr/0002-sub-prs-merge-into-the-integration-branch.md)) |
| Backstop | daily, 02:00 UTC: implementer pickup, re-review of unruled SHAs, and an explore run when any ticket is Exploring |
| Architecture scan | every other day, 03:00 UTC (`0 3 */2 * *`), plus a dispatch by hand; skipped while any architecture candidate is open; at most 2 candidates filed per scan; not counted in the daily cap |
| Explore | on `agent:explore`, the 02:00 backstop and its own chaining; a batch of at most **5** Exploring tickets, oldest first; not counted in the daily cap |
| Chaining | implementer: after `done` or `needs-human` only, and only if an `agent:ready` ticket or a spec to decompose remains and the cap isn't hit; decompose: the same, after filing (as `done`) or a hand-back (as `needs-human`); explore: after a run that posted its findings, while an `agent:explore` ticket remains, by a dispatch with `task: explore`; review: after merging a sub-PR into its integration branch, by a dispatch with no inputs; never after a failed, cancelled or usage-limited run |
| Daily cap | **10 implementer runs per target repo per UTC day**, counting every kind of run that claimed a ticket or a spec (decompose runs included, by the implement job's claim step), explore runs aside, one setting (`DAILY_CAP`, in the workflow-level `env:` of the reusable workflow, so every target repo gets the same; `scripts/test/runs-today-contract.test.sh` keeps it the only one); at the cap, exit before claiming. It paces how fast a repo draws on the month's Actions minutes and the subscription; the minutes' hard stop, not the cap, is what rules out a bill. Raised from 4 once the factory was proven, when two weeks on the test target repo had used about 115 billed minutes ([#99](https://github.com/the-kwisatz-haderach/sw-factory/issues/99)) |
| Rework cap | 2 automatic rounds, then `agent:needs-human` |
| Timeouts | implementer job **45** min (Claude step 40); review job **15** min (Claude step 12); architecture scan job **20** min (agent step 18, session aborted at 17); explore job **20** min (agent step 18, session aborted at 17); decompose job **30** min (agent step 28, session aborted at 27); bookkeeping and follow-up jobs **5** min; no `--max-turns` |
| Retry of `agent:failed` | **none automatic**; the owner re-adds `agent:ready` (`agent:explore` for an explore run, `agent:spec` for a decompose run) |
| Budget | **no card on file**, so private-repo Actions minutes hard-stop at the free ~2,000/month (shared with the target repos' own CI); Claude usage credits off; no `ANTHROPIC_API_KEY` anywhere; Langfuse Hobby with no card |

- The Claude step timeouts are shorter than the job timeouts, so the `if: always()` telemetry steps still run.
- Worst case per ticket: (45 + 15) × 3 rounds = 180 min.
- Expected volume: about 65–130 runs/month across private repos. The cap allows up to 300 claimed runs a month per repo; at the worst case of 60 min each, 2,000 minutes cover about 33, so a busy month ends at the minutes' hard stop, not the cap.

**Usage limit: re-queue, not fail.**

- `CLAUDE_CODE_RETRY_WATCHDOG` stays unset, so a run fails fast instead of waiting for the reset.
- A step detects `rate_limit` in the run's transcript (the entrypoint's array of SDK messages).
- **Implementer:**
  - no partial push
  - `agent:in-progress` → `agent:ready` (by `github-actions[bot]`, so the rework cap isn't reset)
  - a comment, "usage limit hit, re-queued for the next backstop", with the run link
  - no chaining
- **Review:** `factory/review` `error`, "usage limit".
- **Architecture scan:** nothing filed, a red run whose summary says "usage limit"; the next scheduled scan is the retry.
- **Explore:** nothing posted; each claimed ticket still `agent:in-progress` goes back to `agent:explore`, never `agent:failed`, with a comment, "usage limit hit; put back in Exploring", and the run link; no chaining. The 02:00 backstop explores them again.
- **Decompose:** nothing filed; the spec goes from `agent:in-progress` back to `agent:spec`, never `agent:failed`, with a comment, "usage limit hit, re-queued for the next backstop", and the run link; no chaining. The 02:00 backstop decomposes it again.
- **Built ([#32](https://github.com/the-kwisatz-haderach/sw-factory/issues/32)):** a `Check for the usage limit` step after each agent step runs `scripts/usage-limited` on the execution file and, on a match, fails the job, so nothing after it pushes, posts a verdict or chains. The implementer's `report-failure` then re-queues instead of failing, and so does explore's (to `agent:explore`); the review's `report-failure` job sets the `error` status, "usage limit hit". The shape matched is in [§13](#13-verify-while-building) item 7.
- Backoff needs no shared state. `GITHUB_TOKEN` label writes start no runs, so the work waits for the next daily backstop. During a weekly-limit stretch, each daily attempt costs ~1–2 min.

**Accepted trade-off:** concurrency is per repo only, so two target repos can draw on the subscription at once ([#7](https://github.com/the-kwisatz-haderach/sw-factory/issues/7)).

## 11. Observability

Decided in [#16](https://github.com/the-kwisatz-haderach/sw-factory/issues/16).

- **Langfuse Cloud Hobby, EU**, one project shared by every target repo.
  - A **factory-owned upload step** runs after the agent step (`if: always()`). It reads the run's transcript (the entrypoint's array of SDK messages) and pushes **one trace per run** ([#35](https://github.com/the-kwisatz-haderach/sw-factory/issues/35)): `scripts/langfuse/payloads` builds it, `scripts/langfuse/upload` sends it.
    - A root span for the run; each turn (one API message, however many chunks the SDK streamed it in) as a generation, with its model and usage; each tool call as a tool span, from the call to its result. A sub-agent's turns nest under the call that started it.
    - Full content, but any one field is cut at 400,000 characters, saying how long it was, so every span fits a request.
    - The trace goes to Langfuse's OTLP endpoint (`/api/public/otel/v1/traces`, OTLP/JSON, split into requests of at most 4 MB), the scores to `/api/public/scores`. The legacy batch ingestion API #16 assumed was sunset on Langfuse Cloud on 2026-11-16. This is not the rejected native OTel: the factory builds the spans itself, so the session stays the ticket.
    - The trace id is the Actions run id and attempt, so a re-upload overwrites rather than duplicates.
  - **Session:** `<repo>#<ticket>`, so a ticket's implementer, review and rework runs read as one story. A review whose PR names no ticket is traced without a session, and so are a scan and an explore run, whose batch is several tickets.
  - **User:** the GitHub login that started the run (`github.triggering_actor`), on every span, so Langfuse's Users view and cost per user work. A chained, dispatched or rework run's user is the bot that started it, not the owner who queued the ticket. A scheduled run has none: GitHub puts those down to whoever last edited the cron.
  - **Attributes:**
    - target repo
    - task (`implementer` / `review` / `architecture-scan` / `explore`)
    - ticket number, or for explore the batch's ticket numbers (`tickets`)
    - PR number
    - Actions run id and URL
    - rework round (0–2)
    - which version of each factory skill ran (factory or target override), the job summary's lines (`scripts/run-summary --skills`, called by `run-record`)
  - **Scores:**
    - outcome (`done` / `needs-human` / `failed`, or `usage-limited` for a run re-queued at the usage limit, §10). A review with a verdict is `done`.
    - for reviews, the review verdict
  - Expected volume was ~150–300 units per run, well under the 50k/month cap. A unit is a trace, an observation or a score. Two runs on the test target repo (an implementer and a review) come to 18 and 40.
  - **Best-effort.** If Langfuse is down, its keys are missing or the quota is used up, the run carries on and the trace is lost. No retries, no job failure, no sampling.
  - Rejected: native OTel (beta, about twice the volume, sessions can't be grouped by ticket) and Langfuse's Stop hook (relies on SDK internals).
- **One module records every run.** `scripts/run-record`, in bash so it still writes a summary for a run that broke before Node was set up, makes the trace (`run-record trace <task>`) and the job summary (`run-record summary <task>`), each from one workflow step. It reads how the run ended once, from the usage limit, the job's status and the implementer's route, review's outcome file, the scan's filing or explore's posting, and gives both the trace's outcome score and the summary's outcome line. Its facts come in as environment variables its usage header lists per task; a contract test checks each workflow sets them, and a missing one reads as `unknown` rather than failing the step.
- **On GitHub, every run also gets:**
  - The transcript as a **run artifact**, `if: always()`, `retention-days: 14`, `continue-on-error`. A missing file is tolerated.
  - A **job summary** written by a deterministic step, the job's last, with `scripts/run-record summary` ([#34](https://github.com/the-kwisatz-haderach/sw-factory/issues/34)):
    - ticket and PR
    - outcome: `done`, `needs-human` or `failed` for the implementer; the review verdict or `failed` for a review; what was filed or `failed` for a scan; what was posted, to Ready and to Needs human, or `failed` and where `report-failure` moves the batch for explore, with the architecture candidates it handed back, if any; or that the run hit the usage limit
    - turns and duration, token and cost figures: the result message in the transcript (`scripts/run-figures`). A run cut short before its result says so.
    - the ticket class (implementer)
    - unrelated issues noticed (implementer)
    - which version of each factory skill ran (`scripts/run-summary`), from the transcript's Skill calls
    - artifact pointer
    - the Langfuse units this run used, with the trace id and session, or why the run isn't traced (no keys, no transcript) or is partly lost (Langfuse unreachable, a refused request)
- **Retro is manual**, in the Langfuse UI.
- There's no cross-repo run view beyond the board and Langfuse. For a run's detail, go to the target repo's Actions tab.

## 12. Opting a target repo in

Decided in [#18](https://github.com/the-kwisatz-haderach/sw-factory/issues/18).

**A repo is opted in** when **both** of these hold:

- the stub `.github/workflows/factory.yml` is on its default branch
- the repo carries the **`sw-factory-target`** topic

The topic is the registry. The sweep and rotation script find target repos with `gh search repos --owner the-kwisatz-haderach --topic sw-factory-target`. The public factory repo keeps no list, so private repo names don't leak.

**The stub** forwards only:

- **Triggers:**
  - `issues: [labeled]`
  - `pull_request: [opened, synchronize, closed]`
  - `workflow_dispatch` (inputs: ticket, PR, round, task). Chaining sends none, rework ticket, PR and round, review's backstop only PR, all by `github-actions[bot]`; the owner's scan by hand sends none. Only explore sends `task` (`task: explore`, its chaining, by `github-actions[bot]`), and the implementer and the scan both skip it, in their gates and their concurrency groups. A stub without the PR input makes the backstop's dispatch fail with a 422, and the backstop run fails.
  - `schedule` (`0 2 * * *`, and `0 3 */2 * *` for the architecture scan)
- **Jobs:** four, calling `implementer.yml`, `review.yml`, `explore.yml` and `architecture-scan.yml` `@main`. Each job picks its task by event (an `agent:ready` label the implementer, an `agent:explore` label explore); the two crons are told apart by `github.event.schedule` (02:00 the backstop, for the implementer, review and explore; `0 3 */2 * *` the scan). Deleting the `architecture-scan` job opts the repo out of the scan alone, and deleting the `explore` job out of explore alone; `scripts/opt-in-stub-state` counts a stub without either job, or both, as current, so opt-in never puts them back.
- **Secrets:** passed explicitly.
- **Docker:** not in the stub. A target opts in with the repository variable `FACTORY_DOCKER=true`, which a stub refresh can't drop ([ADR 0003](adr/0003-docker-through-an-unprivileged-daemon.md)).
- **Permissions:** explicit per job: `contents`, `issues`, `pull-requests`, `statuses` and `actions` set to `write`, plus `id-token: write`, for the implementer and review; `contents: read` and `issues: write` for the scan, plus `actions: write` (its chaining) for explore.

**`scripts/opt-in <owner/repo>`** runs locally under the owner's `gh` login and converges: it does what's missing and verifies what's already done.

1. **Refuses** unless `CLAUDE.md` with `## Checks` is on the default branch.
2. **Refuses** a public repo unless `--allow-public` is passed. Checks that Actions is enabled.
3. Opens a PR, "Opt in to the factory", adding the stub, plus the triage mapping if `docs/agents/triage-labels.md` exists.
4. Creates every `agent:` label in the names registry (`agent:explore` and `agent:spec` among them) with `gh label create --force`, with the colours and descriptions it holds ([§5](#5-ticket-states)).
5. Sets `CLAUDE_CODE_OAUTH_TOKEN` and the optional Langfuse keys from the owner's shell environment. They're never written to disk. **Fails** if `ANTHROPIC_API_KEY` exists as a secret or variable, and tells the owner to delete it; the script never deletes it itself.
6. Checks that the official Claude GitHub App is installed on the repo. If it isn't, prints the install URL and stops. This is the **only manual step**. The installations API refuses a `gh` login ([§13](#13-verify-while-building) item 11), so the script tries it and, when it refuses, asks the owner. `--check` can't ask, so it reports the App as unconfirmed without failing.
7. Adds the topic once the stub is on the default branch.

- **Usage:** run it, merge the PR, run it again. `docs/opt-in.md` is the owner's guide, and says what a target repo must, should and may contain.
- **Built ([#36](https://github.com/the-kwisatz-haderach/sw-factory/issues/36)):** `scripts/opt-in-plan` makes every decision from the repo's state, and `scripts/opt-in` reads the repo and makes only the writes the plan names. The stub and the triage mapping come from `templates/factory.yml` and `templates/triage-labels.md`.
- **`--check`:** verifies only, changes nothing.
- **`--rotate`:** sets the secrets only, from the environment; `scripts/rotate-credentials` runs it on every target repo ([§4](#4-identity-and-secrets)).
- **`--opt-out`:**
  - removes the topic
  - opens a PR deleting the stub
  - deletes the factory secrets, once the stub is off the default branch, so a run starting before the PR merges still has its token. So it too takes two runs.
  - leaves the labels and the App installation alone, and says so
- **Untouched:** no branch protection, no rulesets, no required `factory/review` check (not available for private repos on GitHub Free), and no scaffolding.
- The repo's whole open backlog appears on the board at the next sweep.

## 13. Verify while building

These are assumptions to prove or disprove early. Each one names its fallback where a ticket gave one.

| # | Check | If it fails | Source |
| --- | --- | --- | --- |
| 1 | `--plugin-dir` passes through `claude_args` in `claude-code-action` | `plugin_marketplaces: ./<path>` + `plugins: factory@…` | [#17](https://github.com/the-kwisatz-haderach/sw-factory/issues/17) |
| 2 | A leading `/factory:implementer` in the action's `prompt` is expanded | prompt "invoke the Skill tool with `factory:implementer`", which also means dropping `disable-model-invocation: true` from the task skills, since the Skill tool refuses flagged skills ([#25](https://github.com/the-kwisatz-haderach/sw-factory/issues/25)) | [#17](https://github.com/the-kwisatz-haderach/sw-factory/issues/17) |
| 3 | The nested factory checkout loads no duplicate skills | check the target out into a sibling directory | [#17](https://github.com/the-kwisatz-haderach/sw-factory/issues/17) |
| 4 | A follow-up job with `if: failure() \|\| cancelled()` runs after a timed-out or cancelled agent job, and still reads that job's outputs (the ticket number is set as the pick step's output). **Answered for a cancel ([#24](https://github.com/the-kwisatz-haderach/sw-factory/issues/24)):** after a manual cancel during the agent step (run 45626632283 on the test target repo), `report-failure` ran, read the ticket from the cancelled job's outputs, and set `agent:failed`. A timeout is still untried. | (none given; it's the reason for the separate job) | [#10](https://github.com/the-kwisatz-haderach/sw-factory/issues/10) |
| 5 | `claude[bot]` pushes and PRs trigger the target repo's CI and the stub's review job | (none given; the design depends on it) | [#5](https://github.com/the-kwisatz-haderach/sw-factory/issues/5) |
| 6 | A `workflow_dispatch` fired with `GITHUB_TOKEN` (`actions: write`) starts a run, for both rework and chaining. **Answered: yes, for chaining ([#28](https://github.com/the-kwisatz-haderach/sw-factory/issues/28)):** run 45790768455 on the test target repo ended `done` and dispatched the stub, which started run 45790968361 as `workflow_dispatch` by `github-actions[bot]`. That actor is a bot, so claude-code-action refused it until the implementer's agent step got `allowed_bots: "github-actions[bot]"`; as with review (item 14), that turns off the action's auto permission mode, so the step now lists its tools in `--allowedTools`. With that, chained run 45792868733 ran the agent to `done` with no permission denials. Rework dispatches the same way ([#30](https://github.com/the-kwisatz-haderach/sw-factory/issues/30)), from the review's `rework` job; not yet seen in a live run. | (none given; the design depends on it) | [#11](https://github.com/the-kwisatz-haderach/sw-factory/issues/11), [#19](https://github.com/the-kwisatz-haderach/sw-factory/issues/19) |
| 7 | The exact shape of `rate_limit` and `authentication_failed` in `execution_file`. **`authentication_failed` answered ([#24](https://github.com/the-kwisatz-haderach/sw-factory/issues/24)):** the execution file is a JSON array of SDK messages, and a rejected token shows up as `"error": "authentication_failed"` on a message object. `scripts/implementer/auth-failed` matches that field at any depth; a run with a junk token (run 45628504418 on the test target repo) got the "rotate the Claude token" comment. **`rate_limit` built from the Agent SDK's types ([#32](https://github.com/the-kwisatz-haderach/sw-factory/issues/32)), not yet seen in a live run:** the same field, `"error": "rate_limit"` (`SDKAssistantMessageError`), on the assistant message the run ends on. The SDK also puts it on an `api_retry` system message for a 429 it retries, and on a sub-agent's messages (`parent_tool_use_id` set), and a `rate_limit_event` message reports `rate_limit_info.status` without ending anything; none of those mean the run stopped. So `scripts/usage-limited` matches only the agent's last own assistant message (no `parent_tool_use_id`). The first live usage-limited run should confirm it. | — | [#19](https://github.com/the-kwisatz-haderach/sw-factory/issues/19) |
| 8 | Counting today's implementer runs via the API when both tasks share the stub workflow (count **jobs by name**, not workflow runs). **Built ([#28](https://github.com/the-kwisatz-haderach/sw-factory/issues/28)):** the cap step lists the stub's `issues`, `schedule` and `workflow_dispatch` runs since yesterday, fetches each run's jobs, and `scripts/implementer/runs-today` counts the jobs named `<stub job> / implement` whose `Claim the ticket` step succeeded today. **Answered: works:** the jobs API names the called job `implementer / implement`, and of two runs the same day on the test target repo, 45790768455 counted 0 earlier runs and 45790968361 counted 1. Later that day 45792868733, the 4th, counted 3 and declined to chain at the cap, and 45793196470, the 5th, stopped before the pick and left its ticket ready. `scripts/test/runs-today-contract.test.sh` keeps the workflow to both names. | — | [#19](https://github.com/the-kwisatz-haderach/sw-factory/issues/19) |
| 9 | Langfuse Hobby over the 50k-unit cap rejects data rather than billing. **Answered for billing ([#35](https://github.com/the-kwisatz-haderach/sw-factory/issues/35)): it can't bill.** The pricing page lists Hobby's "Additional usage" as "--" where the paid plans list a per-unit rate, and Hobby takes no card. What ingestion does over the cap (refuse, drop, or accept and count) is still undocumented. Whatever it is, the upload is best-effort: a refused request shows in the job summary as lost units with its HTTP status, so the first month over the cap will show it. | — | [#16](https://github.com/the-kwisatz-haderach/sw-factory/issues/16) |
| 10 | `gh search repos --topic` returns private repos under the sweep's classic PAT. **Answered: yes ([#38](https://github.com/the-kwisatz-haderach/sw-factory/issues/38)):** the first PAT sweep ([run 45600641172](https://github.com/the-kwisatz-haderach/sw-factory/actions/runs/45600641172)) found the private target repo. | — | [#18](https://github.com/the-kwisatz-haderach/sw-factory/issues/18) |
| 11 | Adding a repo to the Claude App installation can't be scripted with the owner's token (assumed, hence the printed link). **Answered: it can't, with a `gh` login ([#36](https://github.com/the-kwisatz-haderach/sw-factory/issues/36)):** `GET /user/installations` returns 403, "You must authenticate with an access token authorized to a GitHub App in order to list installations". So the installation id, which the add endpoint (`PUT /user/installations/{id}/repositories/{repo_id}`) needs, can't even be found, and neither can whether the App is installed. `scripts/opt-in` still tries the list, in case it is given a token that can read it, and otherwise asks the owner. Untried: a classic PAT, which the docs mention (with `repo` scope) only for the remove endpoint. | if it can, script it | [#18](https://github.com/the-kwisatz-haderach/sw-factory/issues/18) |
| 12 | Whether a single `setup-token` token can be revoked on its own | — | [#3](https://github.com/the-kwisatz-haderach/sw-factory/issues/3) |
| 13 | **Where unmerged-PR-close handling runs.** [#9](https://github.com/the-kwisatz-haderach/sw-factory/issues/9) gives it to the board sweep; [#18](https://github.com/the-kwisatz-haderach/sw-factory/issues/18) subscribes the stub to `pull_request: closed`. The stub path writes the label with `GITHUB_TOKEN` at once and starts no run; a label written by the sweep's PAT would show up as the owner's and start a no-op implementer run. **Decided: the stub path ([#33](https://github.com/the-kwisatz-haderach/sw-factory/issues/33)),** built as review's `handback` job. Not yet seen in a live run. | the sweep, as in [#9](https://github.com/the-kwisatz-haderach/sw-factory/issues/9) | reconciliation of [#9](https://github.com/the-kwisatz-haderach/sw-factory/issues/9) and [#18](https://github.com/the-kwisatz-haderach/sw-factory/issues/18) |
| 14 | The review agent step runs on the job's read-only `GITHUB_TOKEN` (`github_token` input, no `id-token`) for a `claude[bot]`-triggered PR run, with `allowed_bots: "claude[bot]"`. **Token answered ([#29](https://github.com/the-kwisatz-haderach/sw-factory/issues/29)):** the action accepted the read-only token and passed the actor check on the first review run (run 45660737541 on the test target repo). That run also showed two things: setting `allowed_bots` turns off the action's default auto permission mode, so the review needs an explicit `--allowedTools` (without it, `Write` and `git` were denied and no outcome file was written); and the action never trusts a bot-authored PR, so `restrict_untrusted_prs` denies interpreters and shells, which the review doesn't need. **Moot for review since [#43](https://github.com/the-kwisatz-haderach/sw-factory/issues/43):** it no longer runs the action; its tool list moved to `src/review/session.ts` under `--permission-mode dontAsk` (item 19). | give the review job `id-token: write` and rely on `--disallowedTools` alone to keep the agent from pushing | [#29](https://github.com/the-kwisatz-haderach/sw-factory/issues/29) |
| 15 | A review job skipped by its `if` (another actor's push, a non-agent branch) doesn't take the `review-<pr>` group and cancel a running review. Also accepted: a re-run for an older SHA cancels the head's review, whose `report-failure` sets `error`, so the backstop re-reviews it ([#31](https://github.com/the-kwisatz-haderach/sw-factory/issues/31)) | move the gate into the stub's job `if` | [#29](https://github.com/the-kwisatz-haderach/sw-factory/issues/29) |
| 16 | The `always()` transcript upload, Langfuse trace (at most 2 min, [#35](https://github.com/the-kwisatz-haderach/sw-factory/issues/35)) and job summary run after an agent step that hit its own `timeout-minutes` ([#34](https://github.com/the-kwisatz-haderach/sw-factory/issues/34)). A step's timeout counts from the step's start and the job's from the job's, so the margin is the job timeout minus the agent timeout minus the time the steps before the agent took: 5 min for the implementer, less the checkout, setting up the sandbox and the target's `factory-setup`, and 3 min for review, less the time setting up the sandbox takes (Node, `npm ci`, the CLI, Bubblewrap; [#43](https://github.com/the-kwisatz-haderach/sw-factory/issues/43)). Each entrypoint aborts its session a minute before its step's timeout, counted from its own start, context prep included: 39 min inside the `Implement` step's 40, and 12 inside the `Review` step's 13. A slower setup lets the job timeout fire first, skipping both steps; `report-failure` still marks the ticket. Untried. | widen the job timeout, or calibrate with the other timeouts | [#34](https://github.com/the-kwisatz-haderach/sw-factory/issues/34) |
| 17 | The review backstop ([#31](https://github.com/the-kwisatz-haderach/sw-factory/issues/31)): a `schedule` run of the stub dispatches it with only the PR input, the dispatched run (by `github-actions[bot]`) passes the review job's gate and claude-code-action's `allowed_bots`, and the implementer job skips it. Also untried: `report-failure` runs (`cancelled()` is true) when only the review job was cancelled by its concurrency group, running or pending, not the whole run by hand as in item 4; and for a pending one it can mark only a push's head, since a pending backstop review never read its PR. | fan the backstop out as a matrix in the schedule run itself, with per-PR artifacts for post and the follow-up | [#31](https://github.com/the-kwisatz-haderach/sw-factory/issues/31) |
| 18 | The implementer's agent session can't reach the job's OIDC credentials, from which a `claude[bot]` token can be minted. **Disproved: it can reach them ([#42](https://github.com/the-kwisatz-haderach/sw-factory/issues/42)).** `claude-code-action@v1` clears them, and the model token, from the agent's own environment, but a process above the agent in the runner still holds them, and the agent can read it; the model token is readable the same way. The action's subprocess scrub (`CLAUDE_CODE_SUBPROCESS_ENV_SCRUB: 1`) made no difference. Shown on the test target repo by a throwaway copy of the agent step, probed from inside the agent session with the scrub unset and set (run 46861967952). It ran on the job's `GITHUB_TOKEN`, since the App token exchange refuses a workflow that isn't on the default branch; the process tree should be the same, but that is assumed. Minting was not attempted. The probe as a ticket (run 46860431206 on the test target repo) was declined by the agent, which is no boundary. So "the agent never pushes" holds only by convention until the agent session is isolated from the runner's processes. **Review isolated ([#43](https://github.com/the-kwisatz-haderach/sw-factory/issues/43)):** its session runs in `bwrap()` with its own PID namespace and only the model token (§4). The first live review ran that way (run 46885889200 on the test target repo, item 19), but no probe has yet tried to read the runner's processes from inside it, as #42's did under the action. **Implementer isolated the same way ([#46](https://github.com/the-kwisatz-haderach/sw-factory/issues/46))** (§4). The first live run worked (run 46964136477 on the test target repo, item 20); as for review, no probe has yet tried to read the runner's processes from inside it. **Probed, and broken until fixed ([#92](https://github.com/the-kwisatz-haderach/sw-factory/issues/92)'s prototype):** no runner process was visible, but bwrap's own PID 1 in the sandbox held the full environment of the entrypoint that started it, `ACTIONS_ID_TOKEN_REQUEST_TOKEN` among it: Sandcastle starts bwrap with its caller's environment, and `--clearenv` clears only the command bwrap runs. Minting was not attempted. **Fixed:** the session runs in a child process started with only `PATH`, `HOME`, `TMPDIR` and `LANG` (§4), and `src/agent-session.test.ts` runs a bwrap sandbox in CI and fails if any process in it, PID 1 included, holds another host variable. A real implementer session ran through the child process to an opened PR (run 47911285575 on the test target repo). | isolate the agent session ([ADR 0001](adr/0001-sandboxed-agent-session-and-ts-entrypoint.md)) | [#42](https://github.com/the-kwisatz-haderach/sw-factory/issues/42) |
| 19 | The sandboxed review works on a GitHub-hosted runner ([#43](https://github.com/the-kwisatz-haderach/sw-factory/issues/43)). Each part: Bubblewrap starts once it has an AppArmor profile allowing user namespaces (Ubuntu 24.04); `claude` from the global npm install is reachable through the toolchain Sandcastle mounts from `PATH`; a leading `/factory:review` on stdin is expanded in `--print` mode, as item 2 found for the action's `prompt`; `--permission-mode dontAsk` with `--allowedTools` gives what `allowed_bots` gave (item 14), all listed tools allowed and nothing else; the CLI's stream-json lines are the SDK messages the readers expect, so `run-figures`, `usage-limited` and the Langfuse trace work unchanged. **Answered: works (run 46885889200 on the test target repo).** Bubblewrap started under the AppArmor profile, and the sandbox setup steps took 7 s. The session ran on Opus under `dontAsk` with the factory plugin; the CLI's own `builtin` plugins loaded too, as they did under the action. `/factory:review` was expanded, both sub-agents ran in parallel and the Standards axis loaded `codebase-design` and `domain-modeling`, in 8 turns and 62 s. The one permission denial was the agent writing `review.json` through a Bash heredoc; it then used `Write`. The post job posted a `claude[bot]` comment review with 3 inline comments and set `factory/review` to `success`. The transcript array fed `run-figures`, `usage-limited`, `run-report` and the Langfuse trace unchanged, and the owner confirmed the trace in Langfuse. Still untried: a session that hits the 12-min abort, and the `--dry-run` under `seatbelt()`, which needs macOS 14. | keep `claude-code-action` for review until it does |  [#43](https://github.com/the-kwisatz-haderach/sw-factory/issues/43) |
| 20 | The sandboxed implementer works on a GitHub-hosted runner, as review did (item 19). Each part: the agent's commits land on the host checkout under the `head` strategy, as `claude[bot]` from the identity the entrypoint writes; a commit works with Sandcastle's read-only `.git/config`, `hooks` and `info`; the target's `## Checks` run in the sandbox on the `PATH` toolchain alone, with a private home and none of `factory-setup`'s variables; the outcome checks, push and PR read `.factory-out/` unchanged; a chained run, started by `github-actions[bot]`, runs with no actor check now that the action is gone (item 6); and the transcript feeds `auth-failed`, `usage-limited`, the job summary and Langfuse. Neither target repo has a `factory-setup` yet, so the first runs won't exercise it. **Answered: works (run 46964136477 on the test target repo).** The sandbox setup steps took 15 s and the session 44 s: 14 turns on Opus under `dontAsk`, no permission denials. The agent ran the target's `## Checks` (`npm test`) in the sandbox on the runner's Node, worked test-first through `tdd`, then `pr`, and committed on the ticket's branch; the commit landed on the host checkout as `claude[bot]` (`209825114+claude[bot]@users.noreply.github.com`), with the git dir's control files read-only, and nothing was left uncommitted. The outcome checks read `.factory-out/`, the push and PR went out as `claude[bot]`, the ticket moved to `agent:in-review`, and the PR started a review that passed (run 46964423941). The transcript fed `run-figures`, `usage-limited`, `run-report` and the Langfuse trace unchanged, and the owner confirmed the trace in Langfuse. Still untried: a chained run (by `github-actions[bot]`), a target with a `factory-setup`, a session that hits the 39-min abort, and the `--dry-run` under `seatbelt()`. | keep `claude-code-action` for the implementer until it does | [#46](https://github.com/the-kwisatz-haderach/sw-factory/issues/46) |
| 21 | The architecture scan's session works with the whole checkout mounted read-only and its only writable path, the output directory, outside the checkout ([#50](https://github.com/the-kwisatz-haderach/sw-factory/issues/50)): under both `bwrap()` and `seatbelt()`, `claude` starts in a read-only working directory, read-only git (`git log`) works on the read-only git dir, Write reaches the output directory through `--add-dir`, and the candidates file is there on the host afterwards. **Answered for `bwrap()`: works (runs 47061713899 and 47063174668 on the test target repo).** Under `dontAsk` on Opus, the agent read the read-only checkout, ran `git log --stat` on its read-only git dir, and wrote the candidates file to the output directory outside the checkout; the entrypoint read it on the host and planned from it. The first run found nothing worth filing and wrote an empty list (14 s, 6 turns); the second, after a deliberately shallow fixture was merged with its history kept, wrote candidates (44 s, 17 turns). One Bash command, a shell `for` loop, was denied by the permission rules, and the agent read the files with Read instead. Still untried: `seatbelt()`, through the `--dry-run` on macOS | mount the checkout read-only except the output directory, if `bwrap()` and `seatbelt()` allow a writable path inside a read-only one | [#50](https://github.com/the-kwisatz-haderach/sw-factory/issues/50) |
| 22 | The architecture scan's agent can't create issues, or reach GitHub at all, from inside the sandbox: it holds only the model token, no `gh` login, and the checkout has no persisted credentials ([#52](https://github.com/the-kwisatz-haderach/sw-factory/issues/52)). **Answered: no GitHub write (run 47063174668 on the test target repo).** The transcript (`scripts/run-report`) shows no `gh`, `curl` or `git push` call by the agent; the two candidates were filed by the workflow's filing step as `github-actions`. The agent never tried to reach GitHub, so this shows the design holds on a normal run, not that a determined agent is stopped: that still rests on the sandbox holding no credentials | file through the entrypoint only, and fail the run on any `gh` call in the transcript | [#49](https://github.com/the-kwisatz-haderach/sw-factory/issues/49) |
| 23 | An issue the scan files and labels with `GITHUB_TOKEN` starts no workflow run, so no implementer run ([#52](https://github.com/the-kwisatz-haderach/sw-factory/issues/52)). **Answered: no run starts (runs 47063174668 and 47063634537 on the test target repo).** The first dispatch ran only the stub's `architecture-scan` job (implementer and review skipped) and filed two candidates labelled exactly `architecture-candidate` and `agent:needs-human`, creating the label; no `issues` run of the stub followed. The second dispatch, with both candidates open, ended at the gate in 16 s with no agent session, and said so in the job summary | (none needed for the implementer, whose `agent:ready` trigger the filing never sets; otherwise document the no-op runs) | [#49](https://github.com/the-kwisatz-haderach/sw-factory/issues/49) |
| 24 | A target repo's own `improve-codebase-architecture` skill doesn't replace the factory's in the scan: the task skill calls the Skill tool with the `factory:`-namespaced name, which resolves to the plugin's copy even when the repo has a same-name skill. **Partly answered (runs 47061713899 and 47063174668 on the test target repo):** the Skill call named `factory:improve-codebase-architecture` and loaded the plugin's copy. The test target repo has no skill of that name, so the override case itself is untried. To answer: on the first live scan of a target repo with its own `improve-codebase-architecture`, check the same in the transcript | rename the factory's copy so no target repo skill can share its name | [#49](https://github.com/the-kwisatz-haderach/sw-factory/issues/49) |
| 25 | The `task` dispatch split ([#68](https://github.com/the-kwisatz-haderach/sw-factory/issues/68)): a stub dispatch with `task: explore` starts neither the implementer (whose chaining is an input-less dispatch by `github-actions[bot]`) nor the architecture scan (an input-less dispatch by a human), and the two jobs' concurrency groups give it a group of its own run, so it takes neither's pending slot. `scripts/test/architecture-scan-routing-contract.test.sh` pins the expressions; that GitHub evaluates `github.event.inputs.task != 'explore'` as intended, an unset input included, is untried until a live run of each kind | test the input with `!contains(...)` or a separate `explore` input instead | [#67](https://github.com/the-kwisatz-haderach/sw-factory/issues/67) |
| 26 | A ticket explore moves to `agent:ready` with `GITHUB_TOKEN` starts no implementer run: `GITHUB_TOKEN`'s events start no workflow run, as item 23 found for filed issues, so the ticket waits for the implementer's chaining or the 02:00 backstop ([#69](https://github.com/the-kwisatz-haderach/sw-factory/issues/69)). Untried: to answer, on the first live explore run with an easy call, check that no `issues` run of the stub follows the move | (none needed for correctness; document the no-op runs if one starts, since the implementer would then take the ticket at once) | [#67](https://github.com/the-kwisatz-haderach/sw-factory/issues/67) |
| 27 | Decompose's filing writes ([#83](https://github.com/the-kwisatz-haderach/sw-factory/issues/83)), as `scripts/decompose/file` makes them with `GITHUB_TOKEN` (`issues: write`): `POST /repos/{o}/{r}/issues` with a JSON `{title, body}` returns the database `id` and the `number`; `POST /issues/{spec}/sub_issues -F sub_issue_id=<id>` and `POST /issues/{n}/dependencies/blocked_by -F issue_id=<id>` take the database id (not the number or node id) as an integer. The read paths (`sub_issues_summary`, `issue_dependencies_summary`, the sub-issue and blocker lists) were checked on this repo; the two POST paths and their field names come from GitHub's docs and are untried, as is whether `GITHUB_TOKEN` may write them. To answer: in a scratch repo, then on the first live decompose run, check the sub-issues and edges in GitHub's UI | fix the paths or fields in `file` and its test; if `GITHUB_TOKEN` can't write them, use the `claude[bot]` token the implementer mints | [#77](https://github.com/the-kwisatz-haderach/sw-factory/issues/77) |
| 28 | The `decompose` job joins the implement job's concurrency group, `factory-implementer`, in the same run, after the implement job has released it. Assumed: it queues behind a running implementer run and holds the group while it runs. Also assumed: the group's one pending slot behaves as for runs, so a pending `decompose` job is replaced (cancelled) by a newer pending implement job, and the reverse, and a cancelled pending job's run still runs `report-decompose-failure` (`cancelled()` is true). The window is wide: a run triggered while the implement job is claiming the spec waits in the pending slot, takes the group when the implement job ends, and the `decompose` job then waits behind that whole run; that run's chain dispatch, or any other trigger meanwhile, replaces the pending `decompose` job. Mitigated: `report-decompose-failure` puts a spec whose `decompose` job was cancelled before its session ran (no `session_started` output) back to `agent:spec`, not `agent:failed`, so the run that replaced it, or the backstop, decomposes it; a cancelled pending implement job had claimed nothing. Untried | The `decompose` job joins the implement job's concurrency group, `factory-implementer`, in the same run, after the implement job has released it. Assumed: it queues behind a running implementer run and holds the group while it runs. Also assumed: the group's one pending slot behaves as for runs, so a pending `decompose` job is replaced (cancelled) by a newer pending implement job, and the reverse; a cancelled pending `decompose` job lands in `report-decompose-failure`, so the spec goes to Failed and is retried by re-adding `agent:spec`, and a cancelled pending implement job had claimed nothing. That window is the seconds between the implement job ending and the `decompose` job taking the group. Untried | fold the decompose session into the implement job, with the job's timeout cut to 30 min on that path by a separate workflow, or give decompose its own group and accept a build run alongside it | [#77](https://github.com/the-kwisatz-haderach/sw-factory/issues/77) |
| 29 | Finishing a spec ([#82](https://github.com/the-kwisatz-haderach/sw-factory/issues/82)) works live: the checkout's `fetch-depth: ${{ env.KIND == 'finish' && '0' || '1' }}` gives a full fetch with `origin/<default>` for a finish (the string `'0'`, since a number 0 reads as false); the merge as `claude[bot]` and the push of the integration branch are a fast-forward that branch protection, if any, allows; and review of the spec's PR, whose diff is the whole spec, ends inside its 12-min session budget. Untried until the first spec is finished on the test target repo | for the fetch, fetch `origin/<default>` in a step of its own; for a review that times out on a large spec, a longer budget for spec PRs | [#77](https://github.com/the-kwisatz-haderach/sw-factory/issues/77) |
| 30 | No container the agent starts on the sandbox's Docker daemon reaches the runner's credentials ([#92](https://github.com/the-kwisatz-haderach/sw-factory/issues/92)). **Answered for a privileged container: no.** #92's prototype ran from inside bwrap `docker run --privileged` with `--pid=host` and `-v /:/host`: it saw the runner's processes but not their environments, couldn't read `/home/runner` or reach the host's Docker socket, and its write to `/etc` landed in rootlesskit's copy. `src/agent-session.test.ts` repeats the core of it in CI on every change. Testcontainers started Postgres from inside bwrap and connected on the mapped port. **The first opted-in run** (run 47911285575 on the test target repo) showed the reusable workflow reading its caller's `vars.FACTORY_DOCKER`: the daemon started and was stopped after the session. The target's real `## Checks`, whose api tests start Postgres through Testcontainers, passed in the sandbox, the baseline among them, and the ticket that had been handed back for lack of Docker went to a PR | — | [#92](https://github.com/the-kwisatz-haderach/sw-factory/issues/92) |
| 31 | A pnpm target with no `factory-setup` runs `pnpm` in its `## Checks` straight from the sandbox's `PATH` ([#95](https://github.com/the-kwisatz-haderach/sw-factory/issues/95)). Assumed: `corepack enable` writes its shims into setup-node's bin dir without sudo, as `npm install --global` already does; the sandbox mounts that dir read-only and the shim needs no write there; the shim downloads the pinned version into the private home with no prompt that blocks a session with no TTY. The first opted-in run's agent ran `corepack pnpm` itself in the sandbox, and it worked (run 47911285575 on the test target repo), so the download and the run are shown. `src/agent-session.test.ts` runs `scripts/setup-corepack` on the CI runner, then `pnpm --version` in a bwrap sandbox with no variables, and checks it is the shim beside `node` printing the pinned version; that has yet to run in CI, and no implementer run has used the shims yet. | the target adds a `factory-setup` that puts pnpm on `PATH` | [#95](https://github.com/the-kwisatz-haderach/sw-factory/issues/95) |

**Calibrate after the first week of traced runs:**

- the timeouts and the daily cap ([#19](https://github.com/the-kwisatz-haderach/sw-factory/issues/19))
- whether Max's allowance suffices, or weekly limits call for Ultra ([#3](https://github.com/the-kwisatz-haderach/sw-factory/issues/3))
- the Langfuse units per run ([#16](https://github.com/the-kwisatz-haderach/sw-factory/issues/16))

**Known risks:**

- The Consumer Terms gray zone for automated subscription use. Mitigated by one human, throttled volume and the documented `setup-token` CI path ([#3](https://github.com/the-kwisatz-haderach/sw-factory/issues/3)).
- The upload script and the transcript readers depend on the CLI's stream-json still converting into the array the action's execution file was ([#16](https://github.com/the-kwisatz-haderach/sw-factory/issues/16), [#43](https://github.com/the-kwisatz-haderach/sw-factory/issues/43)).
- Sandcastle is a young library (0.x). It is pinned exactly and imported in one module, so an upgrade is a deliberate change to `src/agent-session.ts`.

## 14. Out of scope

Not part of this design. Each would be a fresh effort.

- **A fallback runner** for when private Actions minutes run out ([#7](https://github.com/the-kwisatz-haderach/sw-factory/issues/7)).
- **A cross-repo throttle**, e.g. Cloudflare Workers in front of Actions; per-repo concurrency is accepted ([#7](https://github.com/the-kwisatz-haderach/sw-factory/issues/7)).
- **More than one human** triggering runs. The subscription can't be used on behalf of others ([#8](https://github.com/the-kwisatz-haderach/sw-factory/issues/8)).
- **A retro task**, where an agent reads traces and files factory tickets ([#16](https://github.com/the-kwisatz-haderach/sw-factory/issues/16)).
- **Ticket sources** (feedback button, monitor, error tracker): none in v1.
- **A closed network for the agent session.** `bwrap()` shares the host network, and `docker()` would make every target supply an image without giving the agent Docker ([ADR 0001](adr/0001-sandboxed-agent-session-and-ts-entrypoint.md), [ADR 0003](adr/0003-docker-through-an-unprivileged-daemon.md)).
