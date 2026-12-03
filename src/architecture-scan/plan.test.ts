import { test } from "node:test";
import assert from "node:assert/strict";
import { describePlan, planIssues } from "./plan.ts";

/** A valid candidate; each test overrides what it is about. */
function candidate(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    title: "Deepen the Order intake module",
    files: ["src/orders/handler.ts", "src/orders/validator.ts"],
    problem: "Order intake is shallow: its interface nearly matches its implementation.",
    solution: "Fold the validator and handler into one Order intake module.",
    benefits: {
      locality: "Intake bugs concentrate in one module.",
      leverage: "One interface for every caller.",
      tests: "Tests hit one interface instead of three.",
    },
    diagrams: {
      before: "flowchart LR\n  H[OrderHandler] --> V[OrderValidator]",
      after: "flowchart LR\n  I[Order intake]",
    },
    strength: "Strong",
    open_questions: ["Does pricing sit behind the seam?"],
    ...overrides,
  };
}

const file = (...candidates: unknown[]) => JSON.stringify({ candidates });

test("a candidate becomes an issue with the full body and the two labels", () => {
  assert.deepEqual(planIssues(file(candidate())), [
    {
      title: "Deepen the Order intake module",
      labels: ["architecture-candidate", "agent:needs-human"],
      body: [
        "**Strength:** Strong",
        "",
        "## Files",
        "",
        "- `src/orders/handler.ts`",
        "- `src/orders/validator.ts`",
        "",
        "## Problem",
        "",
        "Order intake is shallow: its interface nearly matches its implementation.",
        "",
        "## Solution",
        "",
        "Fold the validator and handler into one Order intake module.",
        "",
        "## Benefits",
        "",
        "- **Locality:** Intake bugs concentrate in one module.",
        "- **Leverage:** One interface for every caller.",
        "- **Tests:** Tests hit one interface instead of three.",
        "",
        "## Before",
        "",
        "```mermaid",
        "flowchart LR",
        "  H[OrderHandler] --> V[OrderValidator]",
        "```",
        "",
        "## After",
        "",
        "```mermaid",
        "flowchart LR",
        "  I[Order intake]",
        "```",
        "",
        "## Open questions to grill",
        "",
        "- Does pricing sit behind the seam?",
        "",
        "---",
        "",
        "_Filed by the factory's architecture scan. It needs a human's decisions before it can be Ready._",
        "",
      ].join("\n"),
    },
  ]);
});

test("the plan is described with each issue's title, labels and body", () => {
  const issues = [
    { title: "One", body: "Body one.\n", labels: ["architecture-candidate", "agent:needs-human"] },
    { title: "Two", body: "Body two.\n", labels: ["architecture-candidate", "agent:needs-human"] },
  ];
  assert.equal(
    describePlan(issues),
    [
      "2 architecture candidates to file.",
      "",
      "=== Issue 1: One",
      "Labels: architecture-candidate, agent:needs-human",
      "",
      "Body one.",
      "",
      "=== Issue 2: Two",
      "Labels: architecture-candidate, agent:needs-human",
      "",
      "Body two.",
      "",
    ].join("\n"),
  );
});

test("an empty plan says no candidate is worth filing", () => {
  assert.equal(describePlan([]), "No architecture candidate to file.\n");
});

const titles = (text: string) => planIssues(text).map((i) => i.title);

test("Speculative candidates are dropped and the agent's order is kept", () => {
  assert.deepEqual(
    titles(file(
      candidate({ title: "B", strength: "Worth exploring" }),
      candidate({ title: "S", strength: "Speculative" }),
      candidate({ title: "A", strength: "Strong" }),
    )),
    ["B", "A"],
  );
});

test("at most two issues, the first two eligible", () => {
  assert.deepEqual(
    titles(file(
      candidate({ title: "S", strength: "Speculative" }),
      candidate({ title: "1" }),
      candidate({ title: "2", strength: "Worth exploring" }),
      candidate({ title: "3" }),
    )),
    ["1", "2"],
  );
});

test("an empty list plans no issues", () => {
  assert.deepEqual(planIssues(file()), []);
});

test("an ADR conflict is a warning callout right under the strength", () => {
  const [issue] = planIssues(file(candidate({
    adr_conflict: "Contradicts ADR-0007, but worth reopening because\nintake keeps breaking.",
  })));
  assert.ok(issue?.body.startsWith([
    "**Strength:** Strong",
    "",
    "> [!WARNING]",
    "> **ADR conflict:** Contradicts ADR-0007, but worth reopening because",
    "> intake keeps breaking.",
    "",
    "## Files",
    "",
  ].join("\n")));
});

test("no ADR conflict, or a null one, renders no callout", () => {
  const bodies = planIssues(file(candidate(), candidate({ adr_conflict: null }))).map((i) => i.body);
  assert.equal(bodies.length, 2);
  for (const body of bodies) assert.equal(body.includes("[!WARNING]"), false);
});

const malformed: [string, string, RegExp][] = [
  ["not JSON", "{candidates: [", /isn't JSON/],
  ["no candidates list", JSON.stringify({ issues: [] }), /candidates file: no "candidates" list/],
  ["a bare list", JSON.stringify([candidate()]), /candidates file: no "candidates" list/],
  ["an unknown top-level key", JSON.stringify({ candidates: [], top: 1 }), /unknown key "top"/],
  ["a candidate that isn't an object", file("Deepen it"), /candidate 1: not an object/],
  ["a missing title", file(candidate({ title: undefined })), /candidate 1: "title" must be a non-empty string/],
  ["a title over two lines", file(candidate({ title: "Deepen\nit" })), /candidate 1: "title" must be one line/],
  ["a title over 256 characters", file(candidate({ title: "x".repeat(257) })), /candidate 1: "title" is over 256 characters/],
  ["no files", file(candidate({ files: [] })), /candidate 1: "files" must be a non-empty list of strings/],
  ["an empty problem", file(candidate({ problem: " " })), /candidate 1: "problem" must be a non-empty string/],
  ["no solution", file(candidate({ solution: 3 })), /candidate 1: "solution" must be a non-empty string/],
  ["a missing benefit", file(candidate({ benefits: { locality: "a", leverage: "b" } })), /candidate 1: "benefits.tests" must be a non-empty string/],
  ["an unknown strength", file(candidate({ strength: "strong" })), /candidate 1: "strength" must be one of Strong, Worth exploring, Speculative/],
  ["an ADR conflict that isn't text", file(candidate({ adr_conflict: true })), /candidate 1: "adr_conflict" must be a non-empty string or null/],
  ["no open questions", file(candidate({ open_questions: [] })), /candidate 1: "open_questions" must be a non-empty list of strings/],
  ["an unknown candidate key", file(candidate({ adr_conflicts: "ADR-0001" })), /candidate 1: unknown key "adr_conflicts"/],
  [
    "a diagram that closes the fence",
    file(candidate(), candidate({ diagrams: { before: "flowchart LR\n```\nA", after: "flowchart LR\n  B" } })),
    /candidate 2: "diagrams.before" must not contain a code fence/,
  ],
  [
    "a diagram that isn't Mermaid",
    file(candidate({ diagrams: { before: "flowchart LR\n  A", after: "<svg></svg>" } })),
    /candidate 1: "diagrams.after" must start with a Mermaid diagram type/,
  ],
];

for (const [what, text, error] of malformed) {
  test(`a candidates file with ${what} is an error`, () => {
    assert.throws(() => planIssues(text), error);
  });
}

test("a Speculative candidate is still validated", () => {
  assert.throws(() => planIssues(file(candidate({ strength: "Speculative", files: [] }))), /candidate 1: "files"/);
});

test("every Mermaid diagram type the skill lists is accepted, indented or not", () => {
  for (const type of ["flowchart TD", "graph LR", "sequenceDiagram", "classDiagram", "stateDiagram-v2", "erDiagram"]) {
    const [issue] = planIssues(file(candidate({ diagrams: { before: `  ${type}\n  A`, after: type } })));
    assert.ok(issue?.body.includes(`\`\`\`mermaid\n  ${type}\n  A\n\`\`\``), type);
  }
});

test("a list of only Speculative candidates plans no issues", () => {
  assert.deepEqual(planIssues(file(candidate({ strength: "Speculative" }))), []);
});
