---
name: improve-codebase-architecture
description: Scan a codebase for deepening opportunities, unattended, and write them as ranked architecture candidates for a factory run. Called by the factory:architecture-scan task skill at a fixed step. Use only when factory:architecture-scan calls for it, never for a general request.
metadata:
  upstream:
    source: mattpocock-skills
    skill: improve-codebase-architecture
    version: 1.3.1
    url: "https://github.com/mattpocock/skills/tree/main/skills/engineering/improve-codebase-architecture"
    license: MIT (see LICENSE)
---

# Improve Codebase Architecture

Surface architectural friction and propose **deepening opportunities**: refactors that turn shallow modules into deep ones. The aim is testability and AI-navigability.

**Unattended.** This skill runs inside a factory run with nobody to ask. Where a person would normally be asked, it ends with a **`needs-human` outcome** instead: stop work and hand the calling task skill a question with your recommended answer, or a give-up reason that says what you tried. The task skill decides what that outcome becomes. The task contract wins over this skill wherever they differ.

This skill is _informed_ by the project's domain model and built on a shared design vocabulary:

- Call the Skill tool with `factory:codebase-design` for the architecture vocabulary (**module**, **interface**, **depth**, **seam**, **adapter**, **leverage**, **locality**) and its principles (the deletion test, "the interface is the test surface", "one adapter = hypothetical seam, two = real"). Use these terms exactly in every candidate, and don't drift into "component," "service," "API," or "boundary."
- The domain language in `GLOSSARY.md` gives names to good seams; ADRs in `docs/adr/` record decisions this skill should not re-litigate.

## Process

### 1. Explore

**Scope before you scan: YAGNI.** Deepening a module pays off by making future changes to it easier, so put extra weight on the parts of the codebase that have recently changed. Decide *where* to look before you look:

- If the task skill names a direction (a module, a subsystem, a pain point), take it, and skip the inference below.
- Otherwise, walk back a good stretch of the commit history (`git log --oneline`, `git log --stat`) to find the codebase's hot spots, the files and areas that keep coming up, and let those paths pull your attention first. If the changes are scattered with no clear hot spot, widen the net.

Read the project's domain glossary (`GLOSSARY.md`) and any ADRs in the area you're touching first.

Then spawn a sub-agent to walk the codebase. Don't follow rigid heuristics; explore organically and note where you experience friction:

- Where does understanding one concept require bouncing between many small modules?
- Where are modules **shallow**, with an interface nearly as complex as the implementation?
- Where have pure functions been extracted just for testability, but the real bugs hide in how they're called (no **locality**)?
- Where do tightly-coupled modules leak across their seams?
- Which parts of the codebase are untested, or hard to test through their current interface?

Apply the **deletion test** to anything you suspect is shallow: would deleting it concentrate complexity, or just move it? A "yes, concentrates" is the signal you want.

### 2. Write the candidates

Write the candidates in the file and format the task skill names, **ranked best first**: the candidate you'd tackle first leads. An empty list is a valid result: never invent a candidate to fill it.

Each candidate gives:

- **Title**: short, names the deepening (e.g. "Deepen the Order intake module").
- **Files**: which files/modules are involved.
- **Problem**: why the current architecture is causing friction. One or two sentences: what hurts.
- **Solution**: plain English description of what would change. One or two sentences.
- **Benefits**: in terms of **locality** and **leverage**, and how tests would improve.
- **Before / After diagrams**: two Mermaid diagrams illustrating the shallowness and the deepening (see **Diagrams**).
- **Recommendation strength**: one of `Strong`, `Worth exploring`, `Speculative`.
- **ADR conflict**, if any (see below).
- **Open questions to grill**: the decisions a human must make before the candidate is ready to build (see step 3).

**Use GLOSSARY.md vocabulary for the domain, and the `factory:codebase-design` vocabulary for the architecture.** If `GLOSSARY.md` defines "Order," talk about "the Order intake module," not "the FooBarHandler," and not "the Order service."

**ADR conflicts**: if a candidate contradicts an existing ADR, only surface it when the friction is real enough to warrant revisiting the ADR. Mark it clearly in the candidate's ADR conflict (e.g. _"contradicts ADR-0007, but worth reopening because…"_). Don't list every theoretical refactor an ADR forbids.

Do NOT propose interfaces yet. The interface is decided when a human grills the candidate.

### 3. Open questions to grill

There is no grilling loop in a factory run: a human grills the candidate later, against the filed ticket. Instead, list the questions that grilling would have to settle, so the human starts from them:

- the constraints and dependencies the deepened module must respect
- the shape of the deepened module, and what sits behind the seam
- which tests survive, and which move to the new interface
- any term the deepened module would need in `GLOSSARY.md`, and any decision worth an ADR

Phrase each as a question with your recommended answer where you have one. Don't edit `GLOSSARY.md` or `docs/adr/`: the scan writes nothing in the repo.

## Diagrams

The candidate becomes a GitHub issue, and GitHub renders Mermaid only: no HTML, CSS or SVG. Each candidate gets a **before** and an **after** diagram, each the Mermaid source alone, with no code fence around it. Start each with its diagram type: `flowchart`, `graph`, `sequenceDiagram`, `classDiagram`, `stateDiagram-v2` or `erDiagram`.

- A `flowchart` is the workhorse for dependencies and call flow: "X calls Y calls Z, and look at the mess." Use `classDef` to colour leakage edges red and the deep module dark.
- Sequence diagrams work well for "before: 6 round-trips; after: 1."
- In the after diagram, show the deepened module as one node, with its now-internal parts inside a `subgraph` if they matter.

```
flowchart LR
  A[OrderHandler] --> B[OrderValidator]
  B --> C[OrderRepo]
  C -.leak.-> D[PricingClient]
  classDef leak stroke:#dc2626,stroke-width:2px;
  class C,D leak
```

The diagrams carry the weight. If a diagram needs a paragraph to be understood, redraw the diagram.

## Tone

Plain English, concise, but the architectural nouns and verbs come straight from the `factory:codebase-design` skill. Concision is not an excuse to drift.

**Use exactly:** module, interface, implementation, depth, deep, shallow, seam, adapter, leverage, locality.

**Never substitute:** component, service, unit (for module) · API, signature (for interface) · boundary (for seam) · layer, wrapper (for module, when you mean module).

**Phrasings that fit the style:**

- "Order intake module is shallow: interface nearly matches the implementation."
- "Pricing leaks across the seam."
- "Deepen: one interface, one place to test."
- "Two adapters justify the seam: HTTP in prod, in-memory in tests."

**Benefits** name the gain in glossary terms: *"locality: bugs concentrate in one module"*, *"leverage: one interface, N call sites"*, *"interface shrinks; implementation absorbs the wrappers"*. Don't write *"easier to maintain"* or *"cleaner code"*, because those terms aren't in the glossary and don't earn their place.

No hedging, no throat-clearing, no "it's worth noting that…". If a sentence could be cut, cut it. If a term isn't in the `factory:codebase-design` glossary, reach for one that is before inventing a new one.
