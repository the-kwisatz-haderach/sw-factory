import { test } from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { readOutcome, ticketClasses } from "./outcome.ts";

const classes = ["bug-fix", "refactor"];

test("a done with a known ticket class reads as done", () => {
  assert.deepEqual(readOutcome('{"outcome": "done", "class": "bug-fix"}', classes), {
    ok: true,
    outcome: { outcome: "done", class: "bug-fix" },
  });
});

test("a done without a known ticket class is broken", () => {
  for (const [text, got] of [
    ['{"outcome": "done"}', "<none>"],
    ['{"outcome": "done", "class": "none"}', "none"],
    ['{"outcome": "done", "class": "feature"}', "feature"],
  ]) {
    assert.deepEqual(readOutcome(text, classes), {
      ok: false,
      problem: `Outcome 'done' records no ticket class (got '${got}').`,
    });
  }
});

test("a needs-human reads as needs-human with the agent's comment", () => {
  assert.deepEqual(
    readOutcome('{"outcome": "needs-human", "comment": "Should the cap be 4 or 5? I recommend 4.", "class": "none"}', classes),
    { ok: true, outcome: { outcome: "needs-human", comment: "Should the cap be 4 or 5? I recommend 4." } },
  );
});

test("a needs-human without a comment is broken", () => {
  for (const text of ['{"outcome": "needs-human", "comment": "  "}', '{"outcome": "needs-human"}']) {
    assert.deepEqual(readOutcome(text, classes), { ok: false, problem: "Outcome 'needs-human' carries no comment." });
  }
});

test("a missing, unreadable or unknown outcome file is broken", () => {
  assert.deepEqual(readOutcome(undefined, classes), { ok: false, problem: "The agent wrote no outcome file." });
  for (const text of ["not json", "[]", "null"]) {
    assert.deepEqual(readOutcome(text, classes), { ok: false, problem: "The outcome file is not a JSON object." });
  }
  assert.deepEqual(readOutcome('{"outcome": "maybe"}', classes), { ok: false, problem: "Unknown outcome 'maybe'." });
  assert.deepEqual(readOutcome("{}", classes), { ok: false, problem: "Unknown outcome '<none>'." });
});

test("the ticket classes are the first column of scripts/implementer/ticket-classes", async () => {
  assert.deepEqual(await ticketClasses(resolve(import.meta.dirname, "../..")), [
    "bug-fix",
    "behaviour-change",
    "refactor",
    "docs-config",
  ]);
});
