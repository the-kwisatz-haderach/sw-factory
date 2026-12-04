// The run and output directories are a contract between the entrypoint, the
// implementer skill the agent follows and implementer.yml's steps that read
// the files.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { OUT_DIR, RUN_DIR } from "../run-dirs.ts";
import { readOutcome, ticketClasses } from "./outcome.ts";
import { ROUTES } from "./route.ts";

const root = resolve(import.meta.dirname, "../..");
const skill = readFileSync(resolve(root, "skills/implementer/SKILL.md"), "utf8");
const workflow = readFileSync(resolve(root, ".github/workflows/implementer.yml"), "utf8");
const entrypoint = readFileSync(resolve(root, "src/implementer/main.ts"), "utf8");
const shouldChain = readFileSync(resolve(root, "scripts/implementer/should-chain"), "utf8");

test("the skill writes the PR body and the outcome file to the output directory", () => {
  assert.equal(OUT_DIR, ".factory-out");
  assert.ok(skill.includes("writing to `.factory-out/pr-body.md`"));
  assert.ok(skill.includes("**Write the outcome file** `.factory-out/outcome.json`"));
});

test("the skill reads its inputs from the run directory", () => {
  assert.equal(RUN_DIR, ".factory-run");
  assert.ok(
    skill.includes(
      "**Read** `.factory-run/ticket.md` (and `.factory-run/pr.md` when continuing a PR, `.factory-run/spec.md` and `.factory-run/blockers.md` for a spec's sub-ticket)",
    ),
  );
});

test("implementer.yml names the directories and opens the PR with the agent's body", () => {
  assert.match(workflow, /^ {6}RUN_DIR: \.factory-run$/m);
  assert.match(workflow, /^ {6}OUT_DIR: \.factory-out$/m);
  assert.ok(workflow.includes('{ cat "$OUT_DIR/pr-body.md";'));
});

test("the skill's example outcome files are ones the route reads", async () => {
  const examples = [...skill.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => m[1]?.replace(/^ {3}/gm, ""));
  const classes = await ticketClasses(root);
  assert.deepEqual(
    examples.map((text) => readOutcome(text, classes)),
    [
      { ok: true, outcome: { outcome: "done", class: "bug-fix" } },
      {
        ok: true,
        outcome: { outcome: "needs-human", comment: "<question with your recommended answer, or give-up reason>" },
      },
    ],
  );
});

test("implementer.yml decides the route with the entrypoint's route mode, after fetching the default CLAUDE.md", () => {
  const step = /- name: Check the outcome\n([\s\S]*?)\n\n/.exec(workflow)?.[1] ?? "";
  assert.match(step, /fetch-default-claude-md" "\$RUNNER_TEMP\/default-claude\.md"\n.*src\/implementer\/main\.ts" --route$/m);
  assert.ok(entrypoint.includes('"default-claude.md"'));
});

test("the route mode leaves the hand-back step the files it reads", () => {
  for (const file of ["agent-comment.md", "checks-diff.txt"]) {
    assert.ok(entrypoint.includes(`"${file}"`), file);
    assert.ok(workflow.includes(`"$RUNNER_TEMP/${file}"`), file);
  }
});

test("every route the workflow and should-chain act on is one the route module returns, and each is acted on", () => {
  const routes: readonly string[] = ROUTES;
  const inWorkflow = new Set([...workflow.matchAll(/steps\.outcome\.outputs\.route == '([^']*)'/g)].map((m) => m[1]));
  const inChain = new Set(/^ {2}(done[^)]*)\) ;;$/m.exec(shouldChain)?.[1]?.split("|"));
  for (const route of [...inWorkflow, ...inChain]) assert.ok(route && routes.includes(route), `unknown route ${route}`);
  // A failed run exits the step, so no route output is ever `failed`.
  assert.deepEqual([...inWorkflow].sort(), routes.filter((r) => r !== "failed").sort());
  assert.deepEqual([...inChain].sort(), routes.filter((r) => r !== "failed").sort());
});

test("the pick step and the chain step pick with the same module, from every open issue", () => {
  const steps = ["Pick the next job", "Chain to the next ready ticket"].map(
    (name) => new RegExp(`- name: ${name}\\n([\\s\\S]*?)\\n\\n`).exec(workflow)?.[1] ?? "",
  );
  for (const step of steps) {
    assert.ok(step.includes('"repos/$GH_REPO/issues?state=open&per_page=100"'), step);
    assert.ok(step.includes('| "$FACTORY_NODE" "$FACTORY/src/implementer/pick-main.ts")"'), step);
  }
  assert.ok(!workflow.includes("pick-ticket"));
});

test("the pick step readies what the pick says, then builds from its base into its PR target", () => {
  const step = (name: string) => new RegExp(`- name: ${name}\\n([\\s\\S]*?)\\n\\n`).exec(workflow)?.[1] ?? "";
  const pickStep = step("Pick the next job");
  assert.ok(pickStep.includes("gh issue edit \"$t\" --add-label agent:ready"), pickStep);
  for (const [env, field] of [["SPEC", "spec // empty"], ["BASE_BRANCH", "base"], ["PR_BASE", "prTarget"]]) {
    assert.ok(pickStep.includes(`echo "${env}=$(jq -r '.${field}' <<< "$decision")"`), env);
  }
  assert.ok(pickStep.includes('} >> "$GITHUB_ENV"'));
  assert.ok(step("Make the integration branch").includes('"$FACTORY/scripts/implementer/integration-branch" "$BASE_BRANCH" "$DEFAULT_BRANCH"'));
  assert.ok(workflow.includes("ref: ${{ env.PR_NUMBER != '' && env.BRANCH || env.BASE_BRANCH }}"));
  assert.ok(workflow.includes('--base "$PR_BASE" --head "$BRANCH"'));
  // The entrypoint's prepare and prompt learn the spec from the pick.
  assert.ok(entrypoint.includes('process.env["SPEC"]'));
  const at = (name: string) => workflow.indexOf(`- name: ${name}\n`);
  assert.ok(at("Claim the ticket") < at("Make the integration branch"));
  assert.ok(at("Make the integration branch") < at("Check out the target repo"));
});

test("Node is set up before the pick, which runs without the factory's packages", () => {
  const at = (name: string) => workflow.indexOf(`- name: ${name}\n`);
  assert.ok(at("Set up Node") !== -1 && at("Set up Node") < at("Pick the next job"));
  assert.ok(at("Pick the next job") < at("Set up the sandbox"));
});
