// The run and output directories are a contract between the entrypoint, the
// review skill the agent follows and review.yml's steps that read the files.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { exec } from "../exec.ts";
import { OUT_DIR, RUN_DIR } from "../run-dirs.ts";

const root = resolve(import.meta.dirname, "../..");
const skill = readFileSync(resolve(root, "skills/review/SKILL.md"), "utf8");
const workflow = readFileSync(resolve(root, ".github/workflows/review.yml"), "utf8");

test("the skill writes both files to the output directory", () => {
  assert.equal(OUT_DIR, ".factory-out");
  assert.ok(skill.includes("Write `.factory-out/review.json`"));
  assert.ok(skill.includes("write `.factory-out/outcome.json`"));
});

test("the skill reads its inputs from the run directory", () => {
  assert.equal(RUN_DIR, ".factory-run");
  assert.ok(skill.includes("Read `.factory-run/ticket.md`, `.factory-run/pr-body.md` and `.factory-run/diff.patch`"));
});

test("review.yml reads the agent's files from the output directory", () => {
  assert.match(workflow, /^ {6}RUN_DIR: \.factory-run$/m);
  assert.match(workflow, /^ {6}OUT_DIR: \.factory-out$/m);
  assert.ok(workflow.includes('cp "$OUT_DIR/outcome.json" "$OUT_DIR/review.json" "$RUNNER_TEMP/verdict/"'));
});

// scripts/review/read-outcome stays bash: the post job that runs it mints a
// claude[bot] token, and carries none of the factory's npm dependencies.
test("the skill's example outcome files are ones read-outcome accepts, with their verdict", async () => {
  const section = skill.slice(skill.indexOf("### 6. Write the outcome file"));
  const examples = [...section.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => m[1] ?? "").slice(0, 2);
  const tmp = mkdtempSync(join(tmpdir(), "review-contract-test-"));
  try {
    const verdicts = [];
    for (const [i, example] of examples.entries()) {
      const file = join(tmp, `outcome-${i}.json`);
      writeFileSync(file, example);
      verdicts.push((await exec(tmp, resolve(root, "scripts/review/read-outcome"), [file, join(tmp, `desc-${i}`)])).trim());
    }
    assert.deepEqual(verdicts, ["pass", "fail"]);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
