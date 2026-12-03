// The planned-writes file is a contract between the entrypoint, which writes
// the plan as JSON, and the workflow's writes check (scripts/explore/to-apply),
// which refuses anything but that plan. The labels are a contract between the
// plan, the batch, the claim and the check.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { ticketClasses } from "../implementer/outcome.ts";
import { CLAIMED_LABEL, handBacks, NEEDS_HUMAN_LABEL, planWrites, READY_LABEL } from "./plan.ts";
import { EXPLORE_LABEL } from "./prepare.ts";

const root = resolve(import.meta.dirname, "../..");
const read = (path: string) => readFileSync(resolve(root, path), "utf8");
const skill = read("skills/explore/SKILL.md");
const toApply = read("scripts/explore/to-apply");
const workflow = read(".github/workflows/explore.yml");

test("the writes check applies the entrypoint's plan as it is", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "apply-contract-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const example = /```json\n([\s\S]*?)```/.exec(skill)?.[1] ?? "";
  const plan = planWrites(example, [4, 9], await ticketClasses(root), [4, 9]);
  assert.ok(plan.ok);
  // As main.ts writes it, with the batch as --batch prints it.
  writeFileSync(join(dir, "planned-writes.json"), JSON.stringify(plan.writes));

  const out = execFileSync(resolve(root, "scripts/explore/to-apply"), [join(dir, "planned-writes.json"), JSON.stringify([4, 9])], {
    encoding: "utf8",
  });

  assert.deepEqual(JSON.parse(out), { writes: plan.writes, summary: "Posted 2 findings: 1 to Ready, 1 to Needs human." });
});

test("the writes check applies the hand-backs of split-out candidates as they are, and only theirs", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "apply-contract-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const writes = handBacks([6, 12]);
  // As --hand-backs prints it, with the candidates as --batch prints them.
  writeFileSync(join(dir, "hand-backs.json"), JSON.stringify(writes));
  const check = (candidates: number[]) =>
    execFileSync(
      resolve(root, "scripts/explore/to-apply"),
      [join(dir, "hand-backs.json"), "[]", JSON.stringify(candidates)],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    );

  assert.deepEqual(JSON.parse(check([6, 12])), { writes, summary: "Handed back 2 architecture candidates to Needs human." });
  assert.throws(() => check([6]));
});

test("the workflow hands candidates back through the writes check, before the batch's session", () => {
  const handBack = workflow.indexOf('"$FACTORY/src/explore/main.ts" --hand-backs > "$RUNNER_TEMP/hand-backs.json"');
  assert.ok(handBack > 0);
  assert.ok(workflow.includes(`"$FACTORY/scripts/explore/to-apply" "$RUNNER_TEMP/hand-backs.json" '[]' "$CANDIDATES"`));
  assert.ok(handBack < workflow.indexOf("- name: Explore\n"));
});

test("the plan's labels are the ones the trigger, the claim and the writes check use", () => {
  assert.deepEqual([EXPLORE_LABEL, CLAIMED_LABEL, READY_LABEL, NEEDS_HUMAN_LABEL], [
    "agent:explore", "agent:in-progress", "agent:ready", "agent:needs-human",
  ]);
  assert.ok(toApply.includes(`.remove == "${CLAIMED_LABEL}"`));
  assert.ok(toApply.includes(`(.add == "${READY_LABEL}" or .add == "${NEEDS_HUMAN_LABEL}")`));
  assert.ok(workflow.includes(`github.event.label.name == '${EXPLORE_LABEL}'`));
  assert.ok(workflow.includes(`gh issue edit "$ticket" --remove-label ${EXPLORE_LABEL} --add-label ${CLAIMED_LABEL}`));
});
