// The pick's command line, as implementer.yml runs it: on bare Node 24 (its
// own type stripping, no tsx), since the pick runs before the factory's
// packages are installed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

const main = resolve(import.meta.dirname, "pick-main.ts");
const run = (stdin: string, env: Record<string, string> = { DEFAULT_BRANCH: "main" }) =>
  execFileSync(process.execPath, ["--no-warnings", main], { input: stdin, encoding: "utf8", env, stdio: "pipe" });

const REPO = "https://api.github.com/repos/o/r";
const ready = (number: number, createdAt: string) => ({
  number,
  url: `${REPO}/issues/${number}`,
  created_at: createdAt,
  labels: [{ name: "agent:ready" }],
  parent_issue_url: null,
  issue_dependencies_summary: { blocked_by: 0 },
});

test("reads the open issues on stdin and prints the pick as one line of JSON", () => {
  const issues = [ready(9, "2026-11-20T10:00:00Z"), ready(4, "2026-11-02T10:00:00Z")];
  assert.equal(
    run(JSON.stringify(issues)),
    '{"action":"build","ticket":4,"spec":null,"base":"main","prTarget":"main","ready":[]}\n',
  );
  assert.equal(run("[]"), '{"action":"nothing","ready":[]}\n');
});

test("prints a decompose as one line of JSON too", () => {
  const spec = { ...ready(7, "2026-11-07T10:00:00Z"), labels: [{ name: "agent:spec" }], sub_issues_summary: { total: 0 } };
  assert.equal(run(JSON.stringify([spec])), '{"action":"decompose","spec":7,"ready":[]}\n');
});

test("fails on input that isn't a list of issues", () => {
  assert.throws(() => run('{"message": "Not Found"}'), /not a list of issues/);
});

test("fails without the default branch", () => {
  assert.throws(() => run("[]", {}), /DEFAULT_BRANCH is not set/);
});
