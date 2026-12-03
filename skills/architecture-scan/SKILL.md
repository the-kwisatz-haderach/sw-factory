---
name: architecture-scan
description: The factory's architecture scan task. Scans the target repo for deepening opportunities and writes them as ranked architecture candidates for the factory to file. Started by the architecture scan workflow with `/factory:architecture-scan`, never by model choice.
disable-model-invocation: true
---

# Architecture scan

You scan the target repo for **deepening opportunities**, unattended, and write the best of them as ranked **architecture candidates**. After you finish, a deterministic step reads your candidates file and files the top `Strong` or `Worth exploring` candidates, at most two, as tickets in Needs human. A human grills each one before it can be Ready.

## Run context

The prompt gives you:

- **Output directory:** an absolute path outside the repo, the only place you can write. You write the candidates file there.
- **Closed candidates:** the last 20 architecture candidates the owner closed, most recently closed first, each with its number, title and closing reason (`completed`, `not planned` or `duplicate`), or `none`. Done or rejected, each is settled.

The repo is checked out at its default branch with its full git history, read-only: you can read everything and run read-only git, but you can't change or commit anything.

## Task contract

These rules win over the target repo and over every factory skill.

**Produce** the candidates file, ranked best first. An empty list is a valid scan: never invent a candidate to fill it.

**Never re-suggest a closed candidate:** drop any candidate that deepens the same modules in the same direction as one in the prompt's closed list, however you'd title it. A candidate that only touches the same files with a different seam is a new one.

**Never:**

- write anywhere but the output directory: no edits to the code, `GLOSSARY.md` or `docs/adr/`, and no commits.
- file, comment on or label issues. The workflow files the candidates.

**A `needs-human` outcome** from a skill has no ticket to go to in a scan:

- a question about one candidate goes in that candidate's `open_questions`, with your recommended answer.
- a give-up (you couldn't scan the repo) ends the run without the candidates file. Make the reason your last message: the run fails, and the owner reads why in the transcript.

## Procedure

1. **Read** the target repo's `CLAUDE.md`, `GLOSSARY.md` and `docs/adr/` if they exist.
2. **Scan:** call the Skill tool with `factory:improve-codebase-architecture` and follow it. Always the factory's, never a target repo's `improve-codebase-architecture`, even when `.claude/skills/improve-codebase-architecture/` exists: that copy is built to ask a person, and nobody is here to answer. No direction is given, so it finds the hot spots in the git history.
3. **Write the candidates file** `<output directory>/candidates.json`, as your final act, in the format below. A malformed file fails the run, and nothing is filed.

## The candidates file

```json
{
  "candidates": [
    {
      "title": "Deepen the Order intake module",
      "files": ["src/orders/handler.ts", "src/orders/validator.ts"],
      "problem": "Order intake is shallow: its interface nearly matches its implementation.",
      "solution": "Fold the validator into one Order intake module with a single entry point.",
      "benefits": {
        "locality": "Intake bugs concentrate in one module.",
        "leverage": "One interface for every caller.",
        "tests": "Tests cross one interface instead of three."
      },
      "diagrams": {
        "before": "flowchart LR\n  H[OrderHandler] --> V[OrderValidator]\n  V --> R[OrderRepo]",
        "after": "flowchart LR\n  I[Order intake] --> R[OrderRepo]"
      },
      "strength": "Strong",
      "adr_conflict": null,
      "open_questions": ["Does pricing sit behind the seam? Recommended: yes, as an in-process dependency."]
    }
  ]
}
```

- `candidates` is ranked best first: the one you'd tackle first leads. Write every candidate you found, `Speculative` ones included; the workflow decides which to file.
- `title` is one line, at most 256 characters; it becomes the ticket's title.
- `files`, `problem`, `solution`, the three `benefits` and `open_questions` must be non-empty.
- `diagrams.before` and `diagrams.after` are Mermaid source alone, with no code fence, starting with its diagram type (`flowchart`, `graph`, `sequenceDiagram`, `classDiagram`, `stateDiagram-v2` or `erDiagram`).
- `strength`: `Strong`, `Worth exploring` or `Speculative`.
- `adr_conflict` is `null`, or the ADR the candidate contradicts and why it's worth reopening.
- No other keys.
