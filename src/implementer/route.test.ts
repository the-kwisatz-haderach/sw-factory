import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { routeRun, type Route } from "./route.ts";

const factoryDir = resolve(import.meta.dirname, "../..");
let tmp: string;
let repos = 0;

const git = (repo: string, ...args: string[]) =>
  execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...args], {
    encoding: "utf8",
  }).trim();

const CLAUDE_MD = "# Project\n\n## Checks\n\nnpm test\n\n## Conventions\n\nUse tabs.\n";
const GOOD_BODY = "Closes #7\n\n## Summary\n\nsketch\n\n## Evidence\n\n- before/after\n\n## Merge Danger\n\n**Door:** two-way\n";
const DONE = '{"outcome": "done", "class": "bug-fix", "skills": ["tdd", "pr"], "unrelated": []}';

interface Scenario {
  readonly repo: string;
  readonly baseSha: string;
  readonly defaultClaudeMd: string;
  /** Writes a file in the checkout and, unless `commit` is false, commits it (forced past ignores). */
  readonly put: (path: string, content: string, commit?: boolean) => void;
  readonly out: (outcome: string | undefined, prBody?: string) => void;
  readonly route: () => ReturnType<typeof routeRun>;
}

/**
 * A target repo as a run leaves it: the default branch's CLAUDE.md, the
 * ticket's branch off it (agent/issue-7) with the run directories excluded
 * from git, as prepare does, and the default CLAUDE.md fetched beside it.
 */
function scenario(): Scenario {
  const repo = join(tmp, `repo-${++repos}`);
  mkdirSync(repo);
  git(repo, "init", "-q", "-b", "main");
  writeFileSync(join(repo, "CLAUDE.md"), CLAUDE_MD);
  writeFileSync(join(repo, "app.sh"), "one\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "base");
  const baseSha = git(repo, "rev-parse", "HEAD");
  git(repo, "checkout", "-qb", "agent/issue-7");
  writeFileSync(join(repo, ".git/info/exclude"), ".factory-run/\n.factory-out/\n");
  const defaultClaudeMd = `${repo}-default-claude.md`;
  writeFileSync(defaultClaudeMd, CLAUDE_MD);
  const put = (path: string, content: string, commit = true) => {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), content);
    if (commit) {
      git(repo, "add", "-f", path);
      git(repo, "commit", "-qm", `change ${path}`);
    }
  };
  const out = (outcome: string | undefined, prBody?: string) => {
    mkdirSync(join(repo, ".factory-out"), { recursive: true });
    if (outcome !== undefined) writeFileSync(join(repo, ".factory-out/outcome.json"), outcome);
    if (prBody !== undefined) writeFileSync(join(repo, ".factory-out/pr-body.md"), prBody);
  };
  const route = () => routeRun({ factoryDir, repoDir: repo, ticket: 7, branch: "agent/issue-7", baseSha, defaultClaudeMd });
  return { repo, baseSha, defaultClaudeMd, put, out, route };
}

/** A run that did the work: one commit, a complete PR body and a `done`. */
function doneRun(): Scenario {
  const s = scenario();
  s.put("app.sh", "one\ntwo\n");
  s.out(DONE, GOOD_BODY);
  return s;
}

before(() => {
  tmp = realpathSync(mkdtempSync(join(tmpdir(), "implementer-route-test-")));
});

after(() => rmSync(tmp, { recursive: true, force: true }));

test("a done that keeps the task contract routes done", async () => {
  assert.deepEqual(await doneRun().route(), { route: "done", problems: [], warnings: [] });
});

test("a needs-human routes needs-human with the agent's comment, whatever the checkout holds", async () => {
  const s = scenario();
  s.out('{"outcome": "needs-human", "comment": "Cap 4 or 5? I recommend 4.", "class": "none", "skills": [], "unrelated": []}');
  assert.deepEqual(await s.route(), {
    route: "needs-human",
    problems: [],
    warnings: [],
    comment: "Cap 4 or 5? I recommend 4.",
  });
});

test("a broken outcome file fails the run", async () => {
  const s = scenario();
  s.out(undefined);
  assert.deepEqual(await s.route(), { route: "failed", problems: ["The agent wrote no outcome file."], warnings: [] });
  s.out('{"outcome": "done"}');
  assert.deepEqual(await s.route(), {
    route: "failed",
    problems: ["Outcome 'done' records no ticket class (got '<none>')."],
    warnings: [],
  });
});

test("a done whose PR changes the ## Checks section routes checks-changed with the section diff", async () => {
  const s = doneRun();
  s.put("CLAUDE.md", CLAUDE_MD.replace("npm test\n", "npm test -- --bail\n"));
  assert.deepEqual(await s.route(), {
    route: "checks-changed",
    problems: [],
    warnings: [],
    checksDiff: "--- default branch\n+++ this PR\n@@ -1,4 +1,4 @@\n ## Checks\n \n-npm test\n+npm test -- --bail\n \n",
  });
});

test("a ## Checks section changed earlier in the PR, not by this run, still routes checks-changed", async () => {
  const s = scenario();
  s.put("CLAUDE.md", CLAUDE_MD.replace("npm test\n", "npm run lint\nnpm test\n"));
  const runStart = git(s.repo, "rev-parse", "HEAD");
  s.put("app.sh", "one\ntwo\n");
  s.out(DONE, GOOD_BODY);
  const routed = await routeRun({
    factoryDir,
    repoDir: s.repo,
    ticket: 7,
    branch: "agent/issue-7",
    baseSha: runStart,
    defaultClaudeMd: s.defaultClaudeMd,
  });
  assert.equal(routed.route, "checks-changed");
});

test("deleting CLAUDE.md, or the default branch having none, counts as a ## Checks change", async () => {
  const deleted = doneRun();
  git(deleted.repo, "rm", "-q", "CLAUDE.md");
  git(deleted.repo, "commit", "-qm", "drop CLAUDE.md");
  const routed = await deleted.route();
  assert.equal(routed.route, "checks-changed");
  assert.match(routed.checksDiff ?? "", /^-## Checks$/m);

  const noDefault = doneRun();
  unlinkSync(noDefault.defaultClaudeMd);
  assert.equal((await noDefault.route()).route, "checks-changed");
});

test("a change outside the ## Checks section routes done", async () => {
  const s = doneRun();
  s.put("CLAUDE.md", CLAUDE_MD.replace("Use tabs.", "Use spaces."));
  assert.equal((await s.route()).route, "done");
});

test("a done that breaks the task contract fails the run, naming every broken rule", async () => {
  const s = doneRun();
  s.put(".github/workflows/ci.yml", "on: push\n");
  s.put(".factory-out/outcome.json", DONE);
  git(s.repo, "checkout", "-qb", "elsewhere");
  s.out(DONE, "Fixes the thing.\n\n## Evidence is below\n");
  assert.deepEqual(await s.route(), {
    route: "failed",
    problems: [
      "The PR body is missing: Closes #7, ## Summary, ## Evidence, ## Merge Danger.",
      "The agent left branch agent/issue-7.",
      "The agent committed files it must never touch: .factory-out/outcome.json, .github/workflows/ci.yml.",
    ],
    warnings: [],
  });
});

test("every forbidden path fails the run", async () => {
  for (const path of [
    ".github/workflows/x.yml",
    ".github/actions/factory-setup/action.yml",
    ".factory-run/ticket.md",
    ".factory-out/notes.md",
  ]) {
    const s = doneRun();
    s.put(path, "x\n");
    assert.deepEqual((await s.route()).problems, [`The agent committed files it must never touch: ${path}.`], path);
  }
  const allowed = doneRun();
  allowed.put(".github/actions/other/action.yml", "x\n");
  assert.equal((await allowed.route()).route, "done");
});

test("a done without commits fails the run", async () => {
  const s = scenario();
  s.out(DONE, GOOD_BODY);
  assert.deepEqual((await s.route()).problems, ["Outcome is 'done' but the agent made no commits."]);
});

test("the PR body must close this ticket, not another, and carry real headings", async () => {
  for (const [body, missing] of [
    [GOOD_BODY.replace("Closes #7", "Closes #70"), "Closes #7"],
    [GOOD_BODY.replace("Closes #7", "Closes #8"), "Closes #7"],
    [GOOD_BODY.replace("## Evidence\n", "Evidence is below.\n"), "## Evidence"],
    [GOOD_BODY.replace("## Merge Danger\n", ""), "## Merge Danger"],
  ] as const) {
    const s = doneRun();
    s.out(DONE, body);
    assert.deepEqual((await s.route()).problems, [`The PR body is missing: ${missing}.`], body);
  }
  const prefixed = doneRun();
  prefixed.out(DONE, GOOD_BODY.replace("Closes #7", "This PR: Closes #7."));
  assert.equal((await prefixed.route()).route, "done");
  const absent = scenario();
  absent.put("app.sh", "one\ntwo\n");
  absent.out(DONE);
  assert.deepEqual((await absent.route()).problems, ["The agent wrote no PR body."]);
});

/**
 * A sub-ticket's run: its branch cut from the spec's integration branch,
 * which holds earlier sub-PRs (and anything else pushed to it) that the
 * default branch lacks. `earlier` is committed on the integration branch
 * before the run starts.
 */
function subTicketRun(earlier: Record<string, string>): Scenario {
  const s = scenario();
  git(s.repo, "checkout", "-qb", "agent/spec-9", "main");
  git(s.repo, "branch", "-qD", "agent/issue-7");
  for (const [path, content] of Object.entries(earlier)) s.put(path, content);
  const baseSha = git(s.repo, "rev-parse", "HEAD");
  git(s.repo, "checkout", "-qb", "agent/issue-7");
  s.put("app.sh", "one\nzero\ntwo\n");
  s.out(DONE, GOOD_BODY);
  const route = () =>
    routeRun({ factoryDir, repoDir: s.repo, ticket: 7, branch: "agent/issue-7", baseSha, defaultClaudeMd: s.defaultClaudeMd });
  return { ...s, baseSha, route };
}

test("a sub-ticket's done, on the integration branch, routes done and is judged on this run's commits only", async () => {
  const s = subTicketRun({ "app.sh": "one\nzero\n", ".github/workflows/x.yml": "on: push\n" });
  assert.deepEqual(await s.route(), { route: "done", problems: [], warnings: [] });
});

test("a sub-ticket's ## Checks is still compared with the default branch's, not the integration branch's", async () => {
  const s = subTicketRun({ "CLAUDE.md": CLAUDE_MD.replace("npm test\n", "npm test -- --bail\n") });
  assert.equal((await s.route()).route, "checks-changed");
});

/**
 * A finishing run for spec #7: its integration branch `agent/spec-7` holding
 * two merged sub-PRs, the default branch moved on with a workflow change of
 * its own and merged in by prepare, so the agent starts after the merge.
 * The agent then commits `agentWork`, if any, and writes a done whose PR body
 * closes the spec.
 */
function finishingRun(agentWork: Record<string, string>, { opensPr = true } = {}): Scenario {
  const s = scenario();
  git(s.repo, "checkout", "-qb", "agent/spec-7", "main");
  git(s.repo, "branch", "-qD", "agent/issue-7");
  s.put("app.sh", "one\nzero\n");
  s.put("lib.sh", "lib\n");
  git(s.repo, "checkout", "-q", "main");
  s.put(".github/workflows/ci.yml", "on: push\n");
  s.put("README.md", "readme\n");
  git(s.repo, "checkout", "-q", "agent/spec-7");
  git(s.repo, "merge", "-q", "--no-edit", "main");
  const baseSha = git(s.repo, "rev-parse", "HEAD");
  for (const [path, content] of Object.entries(agentWork)) s.put(path, content);
  s.out(DONE, GOOD_BODY);
  const route = () =>
    routeRun({
      factoryDir, repoDir: s.repo, ticket: 7, branch: "agent/spec-7", baseSha, defaultClaudeMd: s.defaultClaudeMd,
      finish: { conflicts: [], opensPr },
    });
  return { ...s, baseSha, route };
}

test("a finishing run's done routes done, judged on the agent's commits only, not the merged-in default branch", async () => {
  const s = finishingRun({ "app.sh": "one\nzero\ntwo\n" });
  assert.deepEqual(await s.route(), { route: "done", problems: [], warnings: [] });
});

test("a finishing run that opens the spec's PR may add no commits: the integration branch holds the work", async () => {
  assert.deepEqual(await finishingRun({}).route(), { route: "done", problems: [], warnings: [] });
  // Continuing the spec's PR after a failed review, the rework must commit.
  assert.deepEqual((await finishingRun({}, { opensPr: false }).route()).problems, [
    "Outcome is 'done' but the agent made no commits.",
  ]);
});

test("a finishing run's own commit to a forbidden path still fails the run", async () => {
  const s = finishingRun({ ".github/workflows/x.yml": "on: pull_request\n" });
  assert.deepEqual((await s.route()).problems, ["The agent committed files it must never touch: .github/workflows/x.yml."]);
});

test("a finishing run whose merge conflicted routes merge-conflict with the files, whatever the checkout holds", async () => {
  const s = scenario();
  const routed = await routeRun({
    factoryDir, repoDir: s.repo, ticket: 7, branch: "agent/spec-7", baseSha: s.baseSha, defaultClaudeMd: s.defaultClaudeMd,
    finish: { conflicts: ["app.sh", "lib/a b.ts"], opensPr: true },
  });
  assert.deepEqual(routed, { route: "merge-conflict", problems: [], warnings: [], conflicts: ["app.sh", "lib/a b.ts"] });
});

test("uncommitted changes are a warning, not a failure", async () => {
  const s = doneRun();
  s.put("app.sh", "one\ntwo\nthree\n", false);
  assert.deepEqual(await s.route(), {
    route: "done",
    problems: [],
    warnings: ["Uncommitted changes left by the agent are not pushed."],
  });
});

test("a route is a registered one or failed, so comparing with any other is a type error", () => {
  const failed: Route = "failed";
  // @ts-expect-error: `finished` is not a route.
  const unregistered: Route = "finished";
  assert.deepEqual([failed, unregistered], ["failed", "finished"]);
});
