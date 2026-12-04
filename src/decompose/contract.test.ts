// The tickets file is a contract between the decompose skill the agent
// follows and the entrypoint's filing plan: its name, its keys, the cap and
// the blockers' shape.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { FILE_KEYS, MAX_TICKETS, planFiling, TICKET_KEYS, TICKETS_FILE } from "./plan.ts";
import { decomposeSession } from "./session.ts";

const root = resolve(import.meta.dirname, "../..");
const read = (path: string) => readFileSync(resolve(root, path), "utf8");
const skill = read("skills/decompose/SKILL.md");
const examples = [...skill.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => m[1] ?? "");

test("the skill writes the tickets file to the output directory", () => {
  assert.equal(TICKETS_FILE, "tickets.json");
  assert.ok(skill.includes("**Write the tickets file** `<output directory>/tickets.json`"));
});

test("the skill's example tickets file is one the plan files: three tickets, each blocked by earlier ones", () => {
  const plan = planFiling(examples[0] ?? "", 40);
  assert.deepEqual(plan.ok ? plan.tickets.map((t) => t.blockedBy) : plan.problems, [[], [1], [1, 2]]);
});

test("the skill's example hand-back is one the plan hands back", () => {
  const plan = planFiling(examples[1] ?? "", 40);
  assert.deepEqual(plan.ok ? [plan.tickets.length, plan.add] : plan.problems, [0, "agent:needs-human"]);
});

test("the skill names every key of the file and of a ticket", () => {
  assert.deepEqual(FILE_KEYS, ["tickets", "needsHuman"]);
  assert.deepEqual(TICKET_KEYS, ["title", "body", "blockedBy"]);
  for (const key of [...FILE_KEYS, ...TICKET_KEYS]) assert.ok(skill.includes(`- \`${key}\``), key);
});

test("the skill caps a spec at the plan's limit, and says to split a bigger one", () => {
  assert.equal(MAX_TICKETS, 12);
  assert.ok(skill.includes("- it needs more than 12 tickets: ask the owner to split the spec"));
  assert.ok(skill.includes("At most 12 tickets"));
});

test("the skill finds the open tickets and the spec under the headings the prompt gives them", () => {
  const prompt = decomposeSession({ repoDir: "/r", outDir: "/o", factoryDir: "/f" }, 40, "# #40: S\n", [{ number: 7, title: "T" }]).prompt;
  assert.ok(prompt.includes("\n=== Open tickets ===\n\n#7: T\n"));
  assert.ok(prompt.includes("\n=== Spec #40 ===\n"));
  assert.ok(skill.includes("under `=== Open tickets ===`, every other open ticket in the repo as `#<n>: <title>`"));
  assert.ok(skill.includes("under `=== Spec #<n> ===`"));
});

test("the task skill is started by the workflow only and calls no other factory skill", () => {
  assert.match(skill, /^name: decompose$/m);
  assert.match(skill, /^disable-model-invocation: true$/m);
  assert.deepEqual([...skill.matchAll(/factory:[a-z-]+/g)].map((m) => m[0]), ["factory:decompose"]);
});

test("the system prompt names decompose among the task skills", () => {
  assert.ok(read("system.md").includes("`/factory:decompose`"));
});
