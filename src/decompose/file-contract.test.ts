// The plan file is a contract between the entrypoint, which writes the plan
// as JSON, and the workflow's filing script (scripts/decompose/file), which
// refuses anything but that plan. The labels are a contract between the
// plan, the pick, the claim, the filing and report-decompose-failure's
// decision (scripts/decompose/after-failure).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { READY_LABEL as PICK_READY, SPEC_LABEL as PICK_SPEC } from "../implementer/pick.ts";
import { CLAIMED_LABEL, NEEDS_HUMAN_LABEL, PLAN_FILE, planFiling, READY_LABEL, SPEC_LABEL } from "./plan.ts";

const root = resolve(import.meta.dirname, "../..");
const read = (path: string) => readFileSync(resolve(root, path), "utf8");
const skill = read("skills/decompose/SKILL.md");
const fileScript = read("scripts/decompose/file");
const workflow = read(".github/workflows/implementer.yml");
/** A job's block in implementer.yml, from its key to the next job's. */
function job(name: string): string {
  const start = workflow.indexOf(`\n  ${name}:\n`);
  assert.ok(start !== -1, name);
  const rest = workflow.slice(start + 1);
  const next = rest.slice(1).search(/^ {2}[a-z-]+:$/m);
  return next === -1 ? rest : rest.slice(0, next + 1);
}

test("the filing script files the entrypoint's plan as it is", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "file-contract-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const example = /```json\n([\s\S]*?)```/.exec(skill)?.[1] ?? "";
  const plan = planFiling(example, 40);
  assert.ok(plan.ok);
  // As main.ts writes it.
  writeFileSync(join(dir, PLAN_FILE), JSON.stringify(plan));
  // A gh that answers each create with the next number and database id.
  mkdirSync(join(dir, "bin"));
  writeFileSync(
    join(dir, "bin", "gh"),
    `#!/usr/bin/env bash
cat > /dev/null
if [ "$*" = "api -X POST repos/o/r/issues --input -" ]; then
  n=$(( $(cat "${dir}/count" 2> /dev/null || echo 0) + 1 )); echo "$n" > "${dir}/count"
  echo "{\\"id\\": $((9000 + n)), \\"number\\": $((40 + n))}"
fi
`,
  );
  chmodSync(join(dir, "bin", "gh"), 0o755);

  const out = execFileSync(resolve(root, "scripts/decompose/file"), [join(dir, PLAN_FILE)], {
    encoding: "utf8",
    env: { ...process.env, GH_REPO: "o/r", PATH: `${join(dir, "bin")}:${process.env["PATH"]}` },
  });

  assert.equal(out.trimEnd().split("\n").at(-1), "Filed 3 sub-tickets of #40: #41, #42, #43.");
});

test("the plan's labels are the ones the pick, the claim, the filing and report-decompose-failure use", () => {
  assert.deepEqual([CLAIMED_LABEL, SPEC_LABEL, NEEDS_HUMAN_LABEL, READY_LABEL], [
    "agent:in-progress", "agent:spec", "agent:needs-human", "agent:ready",
  ]);
  assert.equal(SPEC_LABEL, PICK_SPEC);
  assert.equal(READY_LABEL, PICK_READY);
  assert.ok(fileScript.includes(`gh issue edit "$number" --add-label ${READY_LABEL} `));
  assert.ok(workflow.includes(`gh issue edit "$DECOMPOSE" --remove-label ${SPEC_LABEL} --add-label ${CLAIMED_LABEL}`));
  // report-decompose-failure makes the move scripts/decompose/after-failure decides.
  const failure = job("report-decompose-failure");
  assert.ok(failure.includes(`.factory-plugin/scripts/decompose/after-failure "$RESULT"`));
  assert.ok(failure.includes(`gh issue edit "$SPEC" --remove-label "$(jq -r .remove <<< "$decision")" --add-label "$(jq -r .add <<< "$decision")"`));
  const afterFailure = read("scripts/decompose/after-failure");
  assert.ok(afterFailure.includes(`{remove: "${CLAIMED_LABEL}", add: "${SPEC_LABEL}",`));
  assert.ok(afterFailure.includes(`{remove: "${SPEC_LABEL},${CLAIMED_LABEL}", add: "agent:failed",`));
});

test("the decompose job files the plan the entrypoint wrote, after the session and the usage check", () => {
  const decompose = job("decompose");
  assert.ok(decompose.includes(`"$FACTORY/scripts/decompose/file" "$RUNNER_TEMP/${PLAN_FILE}"`));
  const at = (name: string) => decompose.indexOf(`- name: ${name}\n`);
  assert.ok(at("Decompose") !== -1 && at("Decompose") < at("Check for the usage limit"));
  assert.ok(at("Check for the usage limit") < at("File the sub-tickets"));
  assert.ok(at("File the sub-tickets") < at("Chain to the next job"));
});

test("the brakes: the implementer's concurrency group, 30 min job, 28 min agent step", () => {
  const decompose = job("decompose");
  assert.match(decompose, /^ {4}timeout-minutes: 30$/m);
  assert.match(decompose, /^ {6}group: factory-implementer$/m);
  assert.match(decompose, /- name: Decompose\n(?: {8}.*\n)*? {8}timeout-minutes: 28\n/);
  assert.ok(read("src/decompose/main.ts").includes("const BUDGET_MS = 27 * 60_000;"));
});
