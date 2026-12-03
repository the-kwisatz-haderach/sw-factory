// The findings file is a contract between the explore skill the agent
// follows and the entrypoint's write planning: its name, its fields, the
// easy-call conditions, the merits, the recommendations and the ticket
// classes, which are the implementer's (scripts/implementer/ticket-classes).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ticketClasses } from "../implementer/outcome.ts";
import { CONDITIONS, FINDING_KEYS, FINDINGS_FILE, MERITS, planWrites } from "./plan.ts";

const root = resolve(import.meta.dirname, "../..");
const read = (path: string) => readFileSync(resolve(root, path), "utf8");
const skill = read("skills/explore/SKILL.md");
const example = /```json\n([\s\S]*?)```/.exec(skill)?.[1] ?? "";

test("the skill writes the findings file to the output directory", () => {
  assert.equal(FINDINGS_FILE, "findings.json");
  assert.ok(skill.includes("**Write the findings file** `<output directory>/findings.json`"));
});

test("the skill's example findings file is one the planning accepts: an easy call and a decide", async () => {
  const plan = planWrites(example, [4, 9], await ticketClasses(root));
  assert.deepEqual(plan.ok ? plan.writes.map((w) => [w.ticket, w.add]) : plan.problems, [
    [4, "agent:ready"],
    [9, "agent:needs-human"],
  ]);
});

test("the skill names every field of a finding", () => {
  assert.deepEqual(FINDING_KEYS, [
    "ticket", "merit", "ticketClass", "conditions", "duplicateOf", "touches",
    "proposedChange", "acceptanceCheck", "questions", "recommendation",
  ]);
  for (const key of FINDING_KEYS) assert.ok(skill.includes(`- \`${key}\``), key);
});

test("the skill names the easy-call conditions and the merits the planning knows", () => {
  assert.deepEqual(Object.keys(CONDITIONS), ["oneClass", "nameableChange", "noAdrDecision", "noUnaskedChanges", "noOpenQuestions"]);
  for (const key of Object.keys(CONDITIONS)) assert.ok(skill.includes(`  - \`${key}\`: `), key);
  assert.deepEqual(MERITS, ["yes", "no", "unclear"]);
  assert.ok(skill.includes("`merit`: `yes`, `no` or `unclear`"));
});

test("the skill names the recommendations the planning routes", () => {
  assert.ok(skill.includes("`recommendation`: `ready` or `decide`"));
});

test("the skill lists the implementer's ticket classes", async () => {
  const listed = /`ticketClass`: (.*), or `null` when/m.exec(skill)?.[1] ?? "";
  assert.deepEqual([...listed.matchAll(/`([a-z-]+)`/g)].map((m) => m[1]), await ticketClasses(root));
});

test("the task skill is started by the workflow only and calls no other factory skill", () => {
  assert.match(skill, /^name: explore$/m);
  assert.match(skill, /^disable-model-invocation: true$/m);
  assert.deepEqual([...skill.matchAll(/factory:[a-z-]+/g)].map((m) => m[0]), ["factory:explore"]);
});

test("the skill never lets a finding claim a reproduction", () => {
  assert.ok(skill.includes("Never claim to have reproduced, run or observed anything"));
});

test("the system prompt names explore among the task skills", () => {
  assert.ok(read("system.md").includes("`/factory:explore`"));
});
