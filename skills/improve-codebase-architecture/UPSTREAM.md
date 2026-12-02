# Upstream

Vendored from [`mattpocock-skills`](https://github.com/mattpocock/skills) **1.3.1**, `skills/engineering/improve-codebase-architecture/`. MIT licensed: the upstream notice is in [LICENSE](LICENSE) and must stay with this skill.

Re-syncing is a deliberate factory-repo PR: diff this directory against the new upstream version, carry the changes below forward, and bump `metadata.upstream.version` in `SKILL.md` and the version above.

## Factory adaptations

Common to every factory skill:

- Model-invocable, so a factory task skill can call it through the Skill tool at a fixed step (`disable-model-invocation: true` blocks the Skill tool). The `description` restricts it to calls from `factory:architecture-scan`.
- Every "ask the user" becomes a `needs-human` outcome (a question with a recommended answer, or a give-up reason) handed back to the task skill.
- No dependency on `docs/agents/*`. Cross-references use `factory:` names.
- Upstream's `agents/openai.yaml` (Codex metadata) is dropped.

Specific to `improve-codebase-architecture`:

- **No same-name override.** `factory:architecture-scan` always calls this skill, never a target repo's copy, since upstream's interactive loop would hang an unattended run (design spec §6).
- Step 1: "the user named a direction" becomes "the task skill names a direction".
- Step 2: no HTML report, no temp file and no opening a browser. The candidates are written, ranked best first, in the file and format `factory:architecture-scan` names, which the factory files as GitHub issues. Each card's fields are kept, plus the ADR conflict and the open questions to grill. "Which of these would you like to explore?" and the Top recommendation section are dropped: the ranking replaces them.
- Step 3: no grilling loop and no inline `GLOSSARY.md` or ADR edits. The questions the grilling would settle are listed per candidate instead, for the human who grills the filed ticket.
- `HTML-REPORT.md` is dropped. Its Mermaid pattern and its Tone section are carried into `SKILL.md` (**Diagrams**, **Tone**); the hand-built HTML/SVG diagram patterns and the styling guidance are dropped, since GitHub renders only Mermaid.
