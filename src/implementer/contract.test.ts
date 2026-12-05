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
const chainScript = readFileSync(resolve(root, "scripts/implementer/chain"), "utf8");
const runRecord = readFileSync(resolve(root, "scripts/run-record"), "utf8");

test("the skill writes the PR body and the outcome file to the output directory", () => {
  assert.equal(OUT_DIR, ".factory-out");
  assert.ok(skill.includes("writing to `.factory-out/pr-body.md`"));
  assert.ok(skill.includes("**Write the outcome file** `.factory-out/outcome.json`"));
});

test("the skill reads its inputs from the run directory", () => {
  assert.equal(RUN_DIR, ".factory-run");
  assert.ok(
    skill.includes(
      "**Read** `.factory-run/ticket.md` (and `.factory-run/pr.md` when continuing a PR, `.factory-run/spec.md` and `.factory-run/blockers.md` for a spec's sub-ticket, `.factory-run/sub-tickets.md` when finishing a spec)",
    ),
  );
  // The finishing prompt's Spec line, as session.ts writes it.
  assert.ok(skill.includes("``#<n>, finishing on `agent/spec-<n>` into the default branch``"));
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
  for (const file of ["agent-comment.md", "checks-diff.txt", "merge-conflicts.txt"]) {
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

test("run-record reads and words every route the route module returns", () => {
  const routes: readonly string[] = ROUTES;
  const read = /case "\$\{ROUTE:-\}" in ([^)]*)\) end="\$ROUTE" ;; esac/.exec(runRecord)?.[1]?.split("|");
  assert.deepEqual(read?.sort(), routes.filter((r) => r !== "failed").sort());
  // Each has its own Outcome line, `failed` and the usage limit included.
  const worded = [...runRecord.matchAll(/^ {4}implementer:([a-z-]+)\) /gm)].map((m) => m[1]);
  assert.deepEqual(worded.sort(), [...routes, "usage-limited"].sort());
});

test("the pick step and the chain script pick with the same module, from every open issue", () => {
  const pickStep = /- name: Pick the next job\n([\s\S]*?)\n\n/.exec(workflow)?.[1] ?? "";
  for (const text of [pickStep, chainScript]) {
    assert.ok(text.includes('"repos/$GH_REPO/issues?state=open&per_page=100"'), text);
    assert.ok(text.includes('gh api --paginate --slurp "repos/$GH_REPO/pulls?state=open&per_page=100" | jq \'add // []\' > "$RUNNER_TEMP/open-prs.json"'), text);
  }
  assert.ok(pickStep.includes('| "$FACTORY_NODE" "$FACTORY/src/implementer/pick-main.ts" "$RUNNER_TEMP/open-prs.json")"'));
  assert.ok(chainScript.includes('| "$FACTORY_NODE" "$here/../../src/implementer/pick-main.ts" "$RUNNER_TEMP/open-prs.json")"'));
  assert.ok(!workflow.includes("pick-ticket"));
  // The pick runs in the pick step and, for every chain, in the chain script only.
  assert.equal([...workflow.matchAll(/src\/implementer\/pick-main\.ts"/g)].length, 1);
  assert.equal([...workflow.matchAll(/"\$FACTORY\/scripts\/implementer\/chain" "\$(ROUTE|route)"/g)].length, 2);
  // Both jobs that chain record the Node the chain script runs the pick on.
  assert.equal([...workflow.matchAll(/echo "FACTORY_NODE=\$/g)].length, 2);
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

test("a finish runs on the spec's integration branch, with the history to merge, and never deletes it", () => {
  const step = (name: string) => new RegExp(`- name: ${name}\\n([\\s\\S]*?)\\n\\n`).exec(workflow)?.[1] ?? "";
  const pickStep = step("Pick the next job");
  // The spec is the run's ticket, on its integration branch, into the default branch.
  for (const line of [
    "    finish)\n",
    'ticket="$(jq -r \'.spec\' <<< "$decision")"',
    'branch="$(jq -r \'.base\' <<< "$decision")"',
    'queue="$(jq -r \'.queue\' <<< "$decision")"',
    'echo "KIND=$kind"',
    'echo "TICKET=$ticket"',
    'echo "BRANCH=$branch"',
    'echo "QUEUE_LABEL=$queue"',
  ]) {
    assert.ok(pickStep.includes(line), line);
  }
  // The entrypoint learns it is finishing from KIND, and merges the default branch in.
  assert.ok(entrypoint.includes('process.env["KIND"] === "finish"'));
  assert.ok(workflow.includes("fetch-depth: ${{ env.KIND == 'finish' && '0' || '1' }}"));
  // Claimed from, and handed back or re-queued to, the label it was picked by.
  assert.ok(step("Claim the ticket").includes('--remove-label "$QUEUE_LABEL" --add-label agent:in-progress'));
  // Pre-flight's hand-back.
  assert.ok(workflow.includes('gh issue edit "$TICKET" --remove-label "$QUEUE_LABEL" --add-label agent:needs-human'));
  assert.ok(workflow.includes("queue: ${{ steps.pick.outputs.queue }}"));
  assert.ok(step("Re-queue the ticket after the usage limit").includes('--remove-label agent:in-progress --add-label "$QUEUE_LABEL"'));
  // Only a ticket's leftover branch is deleted, never an integration branch.
  assert.ok(workflow.includes('if [ -z "$PR_NUMBER" ] && [[ "$BRANCH" == agent/issue-* ]]; then'));
  assert.equal(workflow.match(/--delete "refs\/heads\/\$BRANCH"/g)?.length, 1);
});

test("Node is set up before the pick, which runs without the factory's packages", () => {
  const at = (name: string) => workflow.indexOf(`- name: ${name}\n`);
  assert.ok(at("Set up Node") !== -1 && at("Set up Node") < at("Pick the next job"));
  assert.ok(at("Pick the next job") < at("Set up the sandbox"));
});
