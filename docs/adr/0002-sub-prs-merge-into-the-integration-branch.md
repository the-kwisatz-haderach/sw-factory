---
status: accepted
---
# Sub-PRs merge into the integration branch on a review pass; the owner reviews only the spec's PR

A spec is built as several sub-tickets, each with its own PR into the spec's integration branch. When the automated review passes such a PR, the factory merges it at once, closes its sub-ticket, and moves on to the next one in the frontier. The owner reviews and merges only the spec's PR, from the integration branch into the default branch. This narrows the standing brake "the owner reviews and merges every PR; no auto-merge" to "every PR into the default branch". A spec is meant to be built with no human in between, and gating every sub-PR on the owner would make the owner the bottleneck the factory exists to remove.

## Considered options

- **The owner reviews every sub-PR.** Rejected: a spec of 10 sub-tickets would wait on the owner 10 times, and each sub-ticket blocks the ones behind it.
- **Wait for the target repo's PR CI as well as the review verdict before merging.** Deferred: the stub doesn't forward a CI-completion event. The agent runs `## Checks` on every sub-ticket, and the target repo's CI gates the spec's PR into the default branch.

## Consequences

- A sub-ticket is closed when its PR merges into the integration branch, not when its work reaches the default branch. If the owner closes the spec's PR unmerged, the spec goes to Needs human and its sub-tickets stay closed.
- Nothing reaches the default branch without the owner's review. The owner reviews one large PR per spec instead of several small ones.
