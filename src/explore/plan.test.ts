import { test } from "node:test";
import assert from "node:assert/strict";
import { planWrites } from "./plan.ts";

const CLASSES = ["bug-fix", "behaviour-change", "refactor", "docs-config"];

/** An easy call on ticket 7; each test overrides what it is about. */
function finding(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ticket: 7,
    merit: "yes",
    ticketClass: "bug-fix",
    conditions: {
      oneClass: { met: true, reason: "A wrong total is a bug fix and nothing else." },
      nameableChange: { met: true, reason: "The rounding in one function, checked by its unit test." },
      noAdrDecision: { met: true, reason: "No ADR covers totals." },
      noUnaskedChanges: { met: true, reason: "One internal function; no check, workflow or interface." },
      noOpenQuestions: { met: true, reason: "The ticket says which total and what it should be." },
    },
    duplicateOf: null,
    touches: ["src/cart/total.ts"],
    proposedChange: "Round each line before summing, not the sum.",
    acceptanceCheck: "A cart of three 0.335 lines totals 1.01.",
    questions: [],
    recommendation: "ready",
    ...overrides,
  };
}

const file = (...findings: unknown[]) => JSON.stringify({ findings });

test("an easy call moves to Ready with its finding as one comment", () => {
  assert.deepEqual(planWrites(file(finding()), [7], CLASSES), {
    ok: true,
    writes: [
      {
        ticket: 7,
        remove: "agent:in-progress",
        add: "agent:ready",
        comment: [
          "## Exploration finding",
          "",
          "**Recommendation:** Ready. This is an easy call: every condition below is met.",
          "",
          "- **Merit:** yes",
          "- **Ticket class:** `bug-fix`",
          "- **Touches:** `src/cart/total.ts`",
          "",
          "### Proposed change",
          "",
          "Round each line before summing, not the sum.",
          "",
          "### Acceptance check",
          "",
          "A cart of three 0.335 lines totals 1.01.",
          "",
          "### Easy call",
          "",
          "- [x] **Fits exactly one ticket class:** A wrong total is a bug fix and nothing else.",
          "- [x] **Names its change and acceptance check without guessing:** The rounding in one function, checked by its unit test.",
          "- [x] **Needs no ADR-worthy decision and contradicts no ADR:** No ADR covers totals.",
          "- [x] **Touches no checks, workflows or public interface it doesn't ask for:** One internal function; no check, workflow or interface.",
          "- [x] **Leaves no question for the owner:** The ticket says which total and what it should be.",
          "",
          "---",
          "",
          "_Posted by the factory's explore run, which read the code and ran nothing: nothing here was reproduced._",
          "",
        ].join("\n"),
      },
    ],
  });
});

const refused = (text: string, batch = [7]) => {
  const plan = planWrites(text, batch, CLASSES);
  return plan.ok ? [] : plan.problems;
};

const CONDITION_NAMES = ["oneClass", "nameableChange", "noAdrDecision", "noUnaskedChanges", "noOpenQuestions"];

test("ready is refused when any one easy-call condition isn't met", () => {
  for (const name of CONDITION_NAMES) {
    const conditions = { ...(finding()["conditions"] as object), [name]: { met: false, reason: "Not so." } };
    assert.deepEqual(refused(file(finding({ conditions }))), [`#7: "ready" is refused: ${name} is not met.`], name);
  }
});

test("ready is refused for a ticket without merit, or whose merit is unclear", () => {
  assert.deepEqual(refused(file(finding({ merit: "no" }))), ['#7: "ready" is refused: merit is "no".']);
  assert.deepEqual(refused(file(finding({ merit: "unclear" }))), ['#7: "ready" is refused: merit is "unclear".']);
});

test("ready is refused without a ticket class or with open questions, naming every reason", () => {
  const conditions = {
    ...(finding()["conditions"] as object),
    oneClass: { met: false, reason: "Half bug, half feature." },
    noOpenQuestions: { met: false, reason: "Which currency?" },
  };
  assert.deepEqual(
    refused(
      file(
        finding({
          ticketClass: null,
          conditions,
          questions: [{ question: "Which currency?", recommendedAnswer: "The cart's." }],
        }),
      ),
    ),
    ['#7: "ready" is refused: it has no ticket class; oneClass, noOpenQuestions are not met; it has open questions.'],
  );
});

test("a decide moves to Needs human with its numbered questions and their recommended answers", () => {
  const conditions = { ...(finding()["conditions"] as object), noOpenQuestions: { met: false, reason: "Which currency?" } };
  const plan = planWrites(
    file(
      finding({
        merit: "unclear",
        conditions,
        duplicateOf: 3,
        questions: [
          { question: "Which currency do totals round in?", recommendedAnswer: "The cart's own." },
          { question: "Should old orders be recomputed?", recommendedAnswer: "No: only new carts." },
        ],
        recommendation: "decide",
      }),
    ),
    [7],
    CLASSES,
  );
  assert.ok(plan.ok);
  const [write] = plan.writes;
  assert.equal(write?.add, "agent:needs-human");
  assert.equal(write?.remove, "agent:in-progress");
  const comment = write?.comment ?? "";
  assert.ok(
    comment.startsWith(
      "## Exploration finding\n\n**Recommendation:** Needs human. This isn't an easy call: answer the questions below, then add `agent:ready`, or re-add `agent:explore` to explore it again with your answers.\n\n- **Merit:** unclear\n- **Ticket class:** `bug-fix`\n- **Touches:** `src/cart/total.ts`\n- **Possible duplicate of:** #3\n",
    ),
    comment,
  );
  assert.ok(comment.includes("\n- [ ] **Leaves no question for the owner:** Which currency?\n"), comment);
  assert.ok(
    comment.includes(
      "\n### Questions\n\n1. Which currency do totals round in?\n   **Recommended:** The cart's own.\n2. Should old orders be recomputed?\n   **Recommended:** No: only new carts.\n\n---\n",
    ),
    comment,
  );
});

test("a decide without a question is refused", () => {
  assert.deepEqual(refused(file(finding({ recommendation: "decide" }))), [
    '#7: "decide" needs at least one question with a recommended answer.',
  ]);
});

test("the recommendations this slice doesn't route are refused", () => {
  for (const recommendation of ["close-not-planned", "close-duplicate", "close"]) {
    assert.deepEqual(
      refused(file(finding({ recommendation, merit: "no", questions: [{ question: "Close it?", recommendedAnswer: "Yes." }] }))),
      [`#7: recommendation "${recommendation}" is not routed yet; only ready and decide are.`],
      recommendation,
    );
  }
});

test("every batched ticket needs exactly one finding, and no other ticket may have one", () => {
  assert.deepEqual(refused(file(finding(), finding({ ticket: 9 })), [7, 8]), [
    "#8 is in the batch but has no finding.",
    "#9 has a finding but isn't in the batch.",
  ]);
  assert.deepEqual(refused(file(finding(), finding()), [7]), ["#7 has 2 findings; it must have exactly one."]);
  assert.deepEqual(refused(file(), [7]), ["#7 is in the batch but has no finding."]);
});

test("a batch is planned in its own order, whatever the file's", () => {
  const plan = planWrites(file(finding({ ticket: 9 }), finding()), [7, 9], CLASSES);
  assert.deepEqual(plan.ok ? plan.writes.map((w) => w.ticket) : plan.problems, [7, 9]);
});

test("one inconsistent finding refuses the whole file, listing every problem", () => {
  assert.deepEqual(
    refused(file(finding(), finding({ ticket: 8, merit: "no" }), finding({ ticket: 9, recommendation: "decide" })), [7, 8, 9]),
    ['#8: "ready" is refused: merit is "no".', '#9: "decide" needs at least one question with a recommended answer.'],
  );
});

test("a malformed findings file is refused, naming what is wrong", () => {
  const conditions = finding()["conditions"] as object;
  const cases: [string, string, string[]][] = [
    ["not JSON", "{", ["The findings file isn't JSON."]],
    ["no list", "{}", ['The findings file has no "findings" list.']],
    ["a list at the top", "[]", ['The findings file has no "findings" list.']],
    ["an extra top-level key", JSON.stringify({ findings: [finding()], notes: "" }), ['The findings file: unknown key "notes".']],
    ["a finding that isn't an object", file("x"), ["Finding 1: not an object."]],
    ["a misspelt key", file(finding({ duplicate_of: null })), ['Finding 1 (#7): unknown key "duplicate_of".']],
    ["no ticket", file(finding({ ticket: "7" })), ['Finding 1: "ticket" must be a ticket number.']],
    ["an unknown merit", file(finding({ merit: "maybe" })), ['Finding 1 (#7): "merit" must be yes, no or unclear.']],
    [
      "an unknown ticket class",
      file(finding({ ticketClass: "feature" })),
      ['Finding 1 (#7): "ticketClass" must be null or one of bug-fix, behaviour-change, refactor, docs-config.'],
    ],
    [
      "a missing condition",
      file(finding({ conditions: { ...conditions, noAdrDecision: undefined } })),
      ['Finding 1 (#7): "conditions.noAdrDecision" must be {met: true or false, reason: a non-empty string}.'],
    ],
    [
      "a condition without a reason",
      file(finding({ conditions: { ...conditions, oneClass: { met: true, reason: "" } } })),
      ['Finding 1 (#7): "conditions.oneClass" must be {met: true or false, reason: a non-empty string}.'],
    ],
    [
      "a duplicate that isn't a number",
      file(finding({ duplicateOf: "#3" })),
      ['Finding 1 (#7): "duplicateOf" must be null or a ticket number.'],
    ],
    ["touches not a list", file(finding({ touches: "src" })), ['Finding 1 (#7): "touches" must be a list of non-empty strings.']],
    ["no proposed change", file(finding({ proposedChange: " " })), ['Finding 1 (#7): "proposedChange" must be a non-empty string.']],
    [
      "a question without a recommended answer",
      file(finding({ questions: [{ question: "Which?" }], recommendation: "decide" })),
      ['Finding 1 (#7): "questions" must be a list of {question, recommendedAnswer}, both non-empty strings.'],
    ],
  ];
  for (const [name, text, problems] of cases) assert.deepEqual(refused(text), problems, name);
});

test("no plan ever closes a ticket: every write is a comment and a move out of In progress", () => {
  const conditions = { ...(finding()["conditions"] as object), noAdrDecision: { met: false, reason: "Picks a rounding policy." } };
  const plan = planWrites(
    file(
      finding(),
      finding({
        ticket: 8,
        merit: "no",
        conditions,
        recommendation: "decide",
        questions: [{ question: "Close it?", recommendedAnswer: "Yes, as not planned." }],
      }),
    ),
    [7, 8],
    CLASSES,
  );
  assert.ok(plan.ok);
  assert.equal(plan.writes.length, 2);
  for (const write of plan.writes) {
    assert.deepEqual(Object.keys(write).sort(), ["add", "comment", "remove", "ticket"]);
    assert.equal(write.remove, "agent:in-progress");
    assert.ok(["agent:ready", "agent:needs-human"].includes(write.add));
  }
});
