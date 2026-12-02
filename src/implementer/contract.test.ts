// The run and output directories are a contract between the entrypoint, the
// implementer skill the agent follows and implementer.yml's steps that read
// the files.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { OUT_DIR, RUN_DIR } from "../run-dirs.ts";

const root = resolve(import.meta.dirname, "../..");
const skill = readFileSync(resolve(root, "skills/implementer/SKILL.md"), "utf8");
const workflow = readFileSync(resolve(root, ".github/workflows/implementer.yml"), "utf8");

test("the skill writes the PR body and the outcome file to the output directory", () => {
  assert.equal(OUT_DIR, ".factory-out");
  assert.ok(skill.includes("writing to `.factory-out/pr-body.md`"));
  assert.ok(skill.includes("**Write the outcome file** `.factory-out/outcome.json`"));
});

test("the skill reads its inputs from the run directory", () => {
  assert.equal(RUN_DIR, ".factory-run");
  assert.ok(skill.includes("**Read** `.factory-run/ticket.md` (and `.factory-run/pr.md` when continuing a PR)"));
});

test("implementer.yml reads the agent's files from the output directory and never pushes either directory", () => {
  assert.match(workflow, /^ {6}RUN_DIR: \.factory-run$/m);
  assert.match(workflow, /^ {6}OUT_DIR: \.factory-out$/m);
  assert.ok(workflow.includes('read-outcome" "$OUT_DIR/outcome.json"'));
  assert.ok(workflow.includes('check-pr-body" "$OUT_DIR/pr-body.md" "$TICKET"'));
  assert.ok(workflow.includes('{ cat "$OUT_DIR/pr-body.md";'));
  assert.ok(workflow.includes("|$RUN_DIR/|$OUT_DIR/)"));
});
