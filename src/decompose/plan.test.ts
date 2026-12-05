import { test } from "node:test";
import assert from "node:assert/strict";
import { describePlan, planFiling } from "./plan.ts";

const SPEC = 40;
const file = (o: unknown) => JSON.stringify(o);
const ticket = (title: string, blockedBy: number[] = []) => ({
  title,
  body: `## What to build\n\n${title}.\n\n## Acceptance criteria\n\n- [ ] It works`,
  blockedBy,
});

test("a well-formed file files every ticket in its order, under the spec, then puts the spec back in Building", () => {
  const plan = planFiling(file({ tickets: [ticket("Add the model"), ticket("Add the API", [1]), ticket("Add the UI", [1, 2])] }), SPEC);
  assert.ok(plan.ok, JSON.stringify(plan));
  assert.equal(plan.spec, SPEC);
  assert.deepEqual(
    plan.tickets.map((t) => [t.title, t.blockedBy]),
    [["Add the model", []], ["Add the API", [1]], ["Add the UI", [1, 2]]],
  );
  // Each body names its parent first, as /to-tickets writes it.
  assert.equal(plan.tickets[1]?.body, "## Parent\n\n#40\n\n## What to build\n\nAdd the API.\n\n## Acceptance criteria\n\n- [ ] It works\n");
  assert.equal(plan.remove, "agent:in-progress");
  assert.equal(plan.add, "agent:spec");
  assert.equal(
    plan.comment,
    [
      "## Decomposed",
      "",
      "The factory sliced this spec into 3 sub-tickets, filed as its sub-issues with their blocking edges, each `agent:ready`. Building starts with the first run:",
      "",
      "1. Add the model",
      "2. Add the API (blocked by 1)",
      "3. Add the UI (blocked by 1, 2)",
      "",
    ].join("\n"),
  );
});

const problems = (text: string) => {
  const plan = planFiling(text, SPEC);
  return plan.ok ? ["(the plan was accepted)"] : plan.problems;
};

test("more than 12 tickets is refused whole: split the spec", () => {
  const tickets = Array.from({ length: 13 }, (_, i) => ticket(`Slice ${i + 1}`));
  assert.deepEqual(problems(file({ tickets })), ["The tickets file lists 13 tickets; at most 12 may be filed: split the spec."]);
  assert.ok(planFiling(file({ tickets: tickets.slice(0, 12) }), SPEC).ok);
});

test("a blocker that isn't an earlier ticket is refused: forward, self or out of range", () => {
  const tickets = [ticket("One", [2]), ticket("Two", [2]), ticket("Three", [0, 1, 1, 9])];
  assert.deepEqual(problems(file({ tickets })), [
    "Ticket 1 (One): blocker 2 isn't an earlier ticket.",
    "Ticket 2 (Two): blocker 2 isn't an earlier ticket.",
    "Ticket 3 (Three): blocker 0 isn't an earlier ticket.",
    "Ticket 3 (Three): blocker 1 is listed twice.",
    "Ticket 3 (Three): blocker 9 isn't an earlier ticket.",
  ]);
});

test("a missing or empty title or body is refused, every problem listed", () => {
  const tickets = [
    { body: "Body.", blockedBy: [] },
    { title: "  ", body: "", blockedBy: [] },
    { title: "Line one\nline two", body: "Body.", blockedBy: [] },
    { title: "x".repeat(257), body: "Body.", blockedBy: [] },
    { title: "Fine", body: "Body.", blockedBy: ["1"], labels: ["agent:ready"] },
  ];
  assert.deepEqual(problems(file({ tickets })), [
    'Ticket 1: "title" must be a non-empty line of at most 256 characters.',
    'Ticket 2: "title" must be a non-empty line of at most 256 characters.',
    'Ticket 2: "body" must be a non-empty string.',
    'Ticket 3: "title" must be a non-empty line of at most 256 characters.',
    'Ticket 4: "title" must be a non-empty line of at most 256 characters.',
    'Ticket 5 (Fine): unknown key "labels".',
    'Ticket 5 (Fine): "blockedBy" must be a list of ticket positions.',
  ]);
});

test("needsHuman files nothing and hands the spec back to Needs human with the agent's question", () => {
  const plan = planFiling(file({ needsHuman: "Should exports be per user or per team?\n\n**Recommended:** per team." }), SPEC);
  assert.ok(plan.ok, JSON.stringify(plan));
  assert.deepEqual(plan.tickets, []);
  assert.equal(plan.remove, "agent:in-progress");
  assert.equal(plan.add, "agent:needs-human");
  assert.equal(
    plan.comment,
    [
      "## Not decomposed",
      "",
      "Should exports be per user or per team?",
      "",
      "**Recommended:** per team.",
      "",
      "---",
      "",
      "Answer in the spec or a comment, then re-add `agent:spec` to slice it again.",
      "",
    ].join("\n"),
  );
  assert.deepEqual(problems(file({ needsHuman: " " })), ['"needsHuman" must be a non-empty string: the question for the owner.']);
});

test("the dry run's description names each ticket it would file, its blockers and body, then the spec's move", () => {
  const plan = planFiling(file({ tickets: [ticket("One"), ticket("Two", [1])] }), SPEC);
  const text = describePlan(plan);
  assert.ok(text.startsWith("=== Ticket 1: One\n\n## Parent\n\n#40\n\n## What to build\n\nOne."), text);
  assert.ok(text.includes("\n=== Ticket 2: Two (blocked by 1)\n\n## Parent\n\n#40\n"), text);
  assert.ok(text.includes("\n=== Spec #40: agent:in-progress -> agent:spec\n\n## Decomposed\n"), text);
  assert.equal(
    describePlan(planFiling("[]", SPEC)),
    'The tickets file is refused:\n- The tickets file must have exactly one of "tickets" or "needsHuman".\n',
  );
});

test("a malformed file is refused", () => {
  assert.deepEqual(problems("not json"), ["The tickets file isn't JSON."]);
  assert.deepEqual(problems("[]"), ['The tickets file must have exactly one of "tickets" or "needsHuman".']);
  assert.deepEqual(problems(file({})), ['The tickets file must have exactly one of "tickets" or "needsHuman".']);
  assert.deepEqual(problems(file({ tickets: [ticket("One")], needsHuman: "Why?" })), [
    'The tickets file must have exactly one of "tickets" or "needsHuman".',
  ]);
  assert.deepEqual(problems(file({ tickets: [ticket("One")], notes: "x" })), ['The tickets file: unknown key "notes".']);
  assert.deepEqual(problems(file({ tickets: {} })), ['"tickets" must be a list of tickets.']);
  assert.deepEqual(problems(file({ tickets: [] })), [
    'The tickets file lists no tickets: a spec that can\'t be sliced is handed back with "needsHuman".',
  ]);
  assert.deepEqual(problems(file({ tickets: ["One"] })), ["Ticket 1: not an object."]);
});
