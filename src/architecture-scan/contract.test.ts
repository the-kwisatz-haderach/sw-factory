// The candidates file is a contract between the architecture-scan skill the
// agent follows and the entrypoint's issue planning; the vendored
// improve-codebase-architecture skill is the factory's in every target repo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { CANDIDATES_FILE, planIssues, STRENGTHS } from "./plan.ts";
import { scanSession } from "./session.ts";

const root = resolve(import.meta.dirname, "../..");
const read = (path: string) => readFileSync(resolve(root, path), "utf8");
const skill = read("skills/architecture-scan/SKILL.md");
const vendored = read("skills/improve-codebase-architecture/SKILL.md");
const system = read("system.md");

test("the skill writes the candidates file to the output directory", () => {
  assert.equal(CANDIDATES_FILE, "candidates.json");
  assert.ok(skill.includes("**Write the candidates file** `<output directory>/candidates.json`"));
});

test("the skill's example candidates file is one the planning accepts", () => {
  const example = /```json\n([\s\S]*?)```/.exec(skill)?.[1];
  assert.ok(example, "the skill has a JSON example");
  assert.deepEqual(
    planIssues(example).map((i) => i.title),
    ["Deepen the Order intake module"],
  );
});

test("the skill names the strengths the planning knows, in rank order", () => {
  assert.deepEqual(STRENGTHS, ["Strong", "Worth exploring", "Speculative"]);
  assert.ok(skill.includes("`strength`: `Strong`, `Worth exploring` or `Speculative`"));
});

test("the scan always calls the factory's improve-codebase-architecture, never a target repo's", () => {
  assert.ok(skill.includes("call the Skill tool with `factory:improve-codebase-architecture`"));
  assert.ok(skill.includes("never a target repo's `improve-codebase-architecture`"));
  assert.ok(system.includes("except `improve-codebase-architecture`, which is always the factory's"));
});

test("the vendored skill is the task skill's to call and records its upstream version", () => {
  assert.match(vendored, /^name: improve-codebase-architecture$/m);
  assert.match(vendored, /^description: .*Use only when factory:architecture-scan calls for it, never for a general request\.$/m);
  assert.doesNotMatch(vendored, /^disable-model-invocation:/m);
  assert.match(vendored, /^ {4}version: 1\.3\.1$/m);
  assert.match(read("skills/improve-codebase-architecture/LICENSE"), /^MIT License/);
});

test("the task skill is started by the workflow only", () => {
  assert.match(skill, /^name: architecture-scan$/m);
  assert.match(skill, /^disable-model-invocation: true$/m);
});

test("the skill reads the closed candidates the prompt gives and never re-suggests one", () => {
  const dirs = { repoDir: "/r", outDir: "/o", factoryDir: "/f" };
  assert.ok(scanSession(dirs, []).prompt.includes("\nClosed candidates: none\n"));
  assert.ok(
    scanSession(dirs, [{ number: 1, title: "T", reason: "not planned" }]).prompt.includes(
      "\nClosed candidates (most recently closed first):\n",
    ),
  );
  assert.ok(skill.includes("- **Closed candidates:**"));
  assert.ok(skill.includes("Never re-suggest a closed candidate"));
});
