# Software Factory

The software factory that builds software across the owner's GitHub repositories. The core vocabulary (task, trigger, run, runner, ticket tracker, git host, orchestrator, observability platform) is defined in `.claude/skills/software-factory/SKILL.md`. This glossary adds only the terms specific to this factory.

## Language

**Factory repo**:
This repository: the single home of the factory's infrastructure and its generic task definitions.
_Avoid_: hub, control repo, meta repo

**Target repo**:
A repository the factory builds software in, after the repo has explicitly opted in. Each target repo is exactly one project, and it holds that project's own skills, domain language and automated checks.
_Avoid_: project repo, client repo, downstream repo, consumer repo

**Ticket state**:
Where a ticket stands in the factory's flow, exactly one at a time: Triage (not yet handed to the factory), Exploring (handed to the factory to judge whether it has merit and is an easy call), Building (a spec handed to the factory to build in full), Ready (handed to the factory), In progress (a run has claimed it), In review (its PR waits for review), Needs human (waiting on purpose for a human to change or decide something first: an agent's question or give-up, a run the factory can't start or judge as things stand, or a proposal the factory filed that needs a human's decisions before it can be Ready), Failed (a run broke while working on it), Done.
_Avoid_: status, stage, column

**Spec**:
A ticket, written by a human, that describes a whole feature too big for one PR. The factory builds it as a set of sub-tickets and delivers it as one PR.
_Avoid_: epic, PRD, parent ticket, plan

**Sub-ticket**:
A ticket that is one slice of a spec, built on its own, and blocked by none or more other sub-tickets of the same spec. A human or the factory may file them.
_Avoid_: child ticket, subtask, slice

**Frontier**:
The open sub-tickets of a spec whose blockers are all closed: the ones that can be built now.
_Avoid_: queue, unblocked set, next tickets

**Integration branch**:
The one branch a spec's sub-tickets are merged into, which becomes the spec's PR once every sub-ticket is closed.
_Avoid_: feature branch, spec branch, epic branch

**Ticket class**:
What kind of work an implementer run takes a ticket to be: a bug fix, a behaviour change, a refactor, or docs or config. It fixes which factory skills the run uses and what the PR's evidence must show. A ticket that fits no class isn't actionable.
_Avoid_: ticket type, category, kind

**Architecture candidate**:
A ticket the factory files proposing one deepening refactor in a target repo. It needs a human's decisions before it can be Ready.
_Avoid_: architecture issue, improvement ticket, suggestion

**Finding**:
What an explore run concludes about one ticket: whether it has merit, what it would touch, whether it is an easy call, and what the owner should decide if it isn't. Posted on the ticket as one comment; the ticket body is never edited.
_Avoid_: verdict (that is review's), triage result, plan, exploration

**Easy call**:
A finding that sends the ticket straight to Ready with no human in between: the ticket fits exactly one ticket class, has merit, can name its change and acceptance check without guessing, needs no ADR-worthy decision and contradicts no ADR, touches no checks, workflows or public interface it doesn't ask for, changes no business rule (what customers pay, what users may do or receive, what they are promised, even when the ticket names the exact value), and leaves no question for the owner. Anything short of that goes to Needs human.
_Avoid_: quick win, trivial ticket, auto-approve

**Outcome file**:
What the agent writes as the last act of its agent session, saying how it ended: done or stopped for a human (for an implementer run), pass or fail (for an automated review). It is the agent's claim, not yet checked.
_Avoid_: result file, agent output, status file

**Route**:
What the factory does with a finished implementer run once it has checked the outcome file against the task contract: open the PR, hand the ticket to a human (the agent stopped, or the PR changes the checks it is judged by), or fail the run (the claim breaks the contract).
_Avoid_: outcome (that is the agent's claim), result, decision

**Review verdict**:
An automated review's pass or fail on one commit of a PR. A fail sends the ticket back for rework, at most twice in a row before a human steps in.
_Avoid_: approval, check result, review status

**Task contract**:
The fixed rules of a task that a target repo cannot override: what the task must produce, when it must stop and hand back, what it must never touch, and the shape of what it hands on.
_Avoid_: prompt, task instructions, base rules

**Factory skill**:
A general-purpose skill the factory ships to every run, used at fixed points of a task. A target repo's own skill of the same name replaces it.
_Avoid_: base skill, shared skill, global skill

**Sandbox**:
The isolated environment, inside the runner, where the agent works during a run, including any containers the agent starts there. It holds only the credentials it is explicitly given, never the runner's own, so the agent can't write to the git host or the ticket tracker.
_Avoid_: container, jail, VM

**Agent session**:
The part of a run where the agent works inside the sandbox, as opposed to the run's deterministic steps on the runner, which claim, push, post and label.
_Avoid_: agent step, Claude step

**Daily cap**:
The most runs that may claim a ticket or a spec in one target repo in one UTC day, the same number for every target repo. Runs that claim nothing (explore runs, architecture scans, runs that find no work) don't count against it.
_Avoid_: rate limit, run limit, quota

**Backstop**:
The once-a-day scheduled run, shortly after the daily cap resets, that picks up whatever no other trigger reached: Ready work left after the cap or a usage limit, PR heads without a review verdict, and tickets still Exploring.
_Avoid_: cron, nightly run, sweeper
