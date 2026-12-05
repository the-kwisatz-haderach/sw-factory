// The pick's command line, as implementer.yml runs it: on bare Node 24 (its
// own type stripping, no tsx), since the pick runs before the factory's
// packages are installed.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const main = resolve(import.meta.dirname, "pick-main.ts");
let tmp: string;
let files = 0;

before(() => {
  tmp = mkdtempSync(join(tmpdir(), "pick-main-test-"));
});

after(() => rmSync(tmp, { recursive: true, force: true }));

/** Runs the pick with `stdin` as the open issues and `openPrs` as the open-PR file's content. */
const run = (stdin: string, openPrs = "[]", env: Record<string, string> = { DEFAULT_BRANCH: "main" }) => {
  const prs = join(tmp, `prs-${++files}.json`);
  writeFileSync(prs, openPrs);
  return execFileSync(process.execPath, ["--no-warnings", main, prs], { input: stdin, encoding: "utf8", env, stdio: "pipe" });
};

const REPO = "https://api.github.com/repos/o/r";
const issue = (number: number, createdAt: string, label: string, subIssues = 0) => ({
  number,
  url: `${REPO}/issues/${number}`,
  created_at: createdAt,
  labels: [{ name: label }],
  parent_issue_url: null,
  issue_dependencies_summary: { blocked_by: 0 },
  sub_issues_summary: { total: subIssues, completed: subIssues },
});
const specPr = { number: 30, head: { ref: "agent/spec-1", repo: { full_name: "o/r" } }, base: { repo: { full_name: "o/r" } } };

test("reads the open issues on stdin and prints the pick as one line of JSON", () => {
  const issues = [issue(9, "2026-11-20T10:00:00Z", "agent:ready"), issue(4, "2026-11-02T10:00:00Z", "agent:ready")];
  assert.equal(
    run(JSON.stringify(issues)),
    '{"action":"build","ticket":4,"spec":null,"base":"main","prTarget":"main","ready":[]}\n',
  );
  assert.equal(run("[]"), '{"action":"nothing","ready":[]}\n');
});

test("reads the open PRs from the file it is given, so a spec whose PR is open isn't finished again", () => {
  const issues = JSON.stringify([issue(1, "2026-10-01T00:00:00Z", "agent:spec", 2)]);
  assert.equal(
    run(issues),
    '{"action":"finish","spec":1,"base":"agent/spec-1","prTarget":"main","queue":"agent:spec","ready":[]}\n',
  );
  assert.equal(run(issues, JSON.stringify([specPr])), '{"action":"nothing","ready":[]}\n');
});

test("prints a decompose as one line of JSON too", () => {
  const spec = issue(7, "2026-11-07T10:00:00Z", "agent:spec", 0);
  assert.equal(run(JSON.stringify([spec])), '{"action":"decompose","spec":7,"ready":[]}\n');
});

test("fails on input that isn't a list of issues or of PRs", () => {
  assert.throws(() => run('{"message": "Not Found"}'), /not a list of issues/);
  assert.throws(() => run("[]", '{"message": "Not Found"}'), /not a list of PRs/);
});

test("fails without the default branch", () => {
  assert.throws(() => run("[]", "[]", {}), /DEFAULT_BRANCH is not set/);
});
