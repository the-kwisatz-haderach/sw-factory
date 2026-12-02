---
name: grill-candidate
description: Grill the owner, locally, on one architecture candidate the factory filed in a target repo, then post the decisions to the ticket as one "Grilling outcome" comment. Run by the owner with `/factory:grill-candidate <issue>`, never by model choice.
argument-hint: <issue number or URL>
disable-model-invocation: true
---

# Grill candidate

The owner runs you in their local checkout of a target repo, with the factory loaded through `--plugin-dir` and without `system.md` (that one is for unattended runs), on one **architecture candidate**: a ticket the factory's architecture scan filed, proposing one deepening refactor, labelled `architecture-candidate` and `agent:needs-human`. You turn that proposal into decisions the implementer can build from. The implementer reads only the ticket thread, so a decision that isn't in your comment doesn't exist for it.

Unlike the factory's other skills, this one is **attended**: the owner is here and makes every decision. You find the facts; you never decide for them.

## Session contract

- **The checkout is read-only.** Read code, `GLOSSARY.md`, `docs/adr/` and git history freely. Glossary terms and ADR-worthy decisions go into the comment; the implementer writes them to the repo in its PR. Drafts live in your messages or in a file under `$(mktemp -d)`, outside the repo.
- **The issue body stays as the scan wrote it.** Your only writes to GitHub are one "Grilling outcome" comment, and the label swap the owner confirms in step 6.
- **The decisions are the owner's.** Every question carries your recommended answer, and waits for theirs.

## Procedure

1. **Read the whole ticket.** Run `gh issue view <issue> --json number,title,body,labels,comments,url` and read the body and every comment, oldest first: the scan's proposal, its open questions, and any discussion or earlier "Grilling outcome" since. Then confirm the checkout is the ticket's repo (`gh repo view --json nameWithOwner`) and note `git rev-parse --short HEAD`. If the repo differs, or the ticket lacks `architecture-candidate`, tell the owner and go on only if they say so.
2. **Read the ground.** The files and modules the candidate names, their tests and callers, `GLOSSARY.md` (or `GLOSSARY-MAP.md` and the context glossaries), and `docs/adr/`. Check the proposal against the code: where the ticket describes code that isn't so, that becomes a question. Send subagents for wide lookups.
3. **Grill in rounds.** Map the decisions as a **design tree**: each decision branches into the ones that hang off it. A round asks the whole **frontier**, every decision whose prerequisites are settled, numbered, each with your recommended answer and the evidence for it (file and line):

   ```
   **Q1. <title>**: <question, with the options where there are several>

   Recommended: <answer>, because <evidence>.
   ```

   Word each question so "yes" accepts the recommendation. Wait for the answers, recompute the frontier, ask the next round. A question that needs a fact is yours to answer by reading the code; put only decisions to the owner. Start from the ticket's "Open questions to grill", and make sure the tree reaches every heading of the comment in step 4.

   **Domain checks**, applied in every round:
   - A term that clashes with `GLOSSARY.md`, or a fuzzy one ("handler", "manager", "service"), becomes a question proposing the canonical term.
   - Probe the new seam with concrete scenarios, the edge cases and the boundaries between concepts, until each one has an answer.
   - A decision the candidate makes against an existing ADR becomes a question: keep the ADR and drop or reshape the candidate, or supersede it.
   - A decision that is hard to reverse, surprising without context, and the result of a real trade-off is **ADR-worthy** (`../domain-modeling/ADR-FORMAT.md`). Record it for the comment.

   The grilling is done when the frontier is empty and the owner confirms you share an understanding. If the owner stops earlier, what's left goes under **Still open**.
4. **Draft the comment** in this shape. Write every heading, with "None" where a heading has nothing, so the implementer can tell "considered" from "forgotten":

   ```markdown
   ## Grilling outcome

   Grilled against `<short sha>` of the target repo. This comment holds the decisions; the issue body is the scan's original proposal.

   ### Interface shape
   <the deepened module's interface: entry points, their inputs and outputs, what callers see>

   ### Behind the seam
   <what moves behind the interface, and which adapters, if any, sit at the seam>

   ### Tests
   <which existing tests survive as they are, which move to the new interface, which are deleted and why>

   ### Ruled out
   <options considered and rejected, each with the reason>

   ### Glossary terms
   <each new or changed term in the `../domain-modeling/GLOSSARY-FORMAT.md` entry format, for the implementer to add>

   ### ADR-worthy decisions
   <each with its context, the decision and why; the implementer writes the ADR citing this comment>

   ### Still open
   <only when the owner stopped early: each open question with your recommended answer>
   ```

   A later "Grilling outcome" replaces an earlier one: say in its first line which decisions it changes.
5. **Post it once.** Show the owner the draft. Post it when they approve it: `gh issue comment <issue> --body-file <draft>`. Fold any edits they ask for into the draft and show it again first.
6. **Offer the hand-off.** Ask: "Swap `agent:needs-human` for `agent:ready`? That starts the implementer on this ticket as a refactor." Recommend no when **Still open** is non-empty. On an explicit yes, run `gh issue edit <issue> --remove-label agent:needs-human --add-label agent:ready`. On anything else the labels stay as they are, and you end the session.
