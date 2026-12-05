// The planned-issues file is a contract between the entrypoint, which writes
// the plan as JSON, and the workflow's filing decision
// (scripts/architecture-scan/to-file), which refuses anything but that plan.
// The `architecture-candidate` label is a contract between the plan, which
// labels the issues, and every script and step that finds or makes them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { CANDIDATE_LABEL, planIssues } from "./plan.ts";

const root = resolve(import.meta.dirname, "../..");
const read = (path: string) => readFileSync(resolve(root, path), "utf8");
const skill = read("skills/architecture-scan/SKILL.md");

test("the filing decision files the entrypoint's plan as it is", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "filing-contract-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const example = /```json\n([\s\S]*?)```/.exec(skill)?.[1] ?? "";
  const planned = planIssues(example);
  // As main.ts writes it.
  writeFileSync(join(dir, "planned-issues.json"), JSON.stringify(planned));

  const out = execFileSync(resolve(root, "scripts/architecture-scan/to-file"), [join(dir, "planned-issues.json")], {
    encoding: "utf8",
  });

  assert.deepEqual(JSON.parse(out), { issues: planned, summary: "Filed 1 architecture candidate." });
});

test("the plan's candidate label is the one the gate, the prep and the filing step use", () => {
  assert.equal(CANDIDATE_LABEL, "architecture-candidate");
  assert.ok(read("scripts/architecture-scan/gate").includes(`--label ${CANDIDATE_LABEL} `));
  assert.ok(read("scripts/architecture-scan/to-file").includes(`.labels == ["${CANDIDATE_LABEL}", name("labels.needsHuman")]`));
  const workflow = read(".github/workflows/architecture-scan.yml");
  assert.ok(workflow.includes(`gh label create ${CANDIDATE_LABEL} `));
  assert.ok(workflow.includes(`--search ${CANDIDATE_LABEL} `));
});
