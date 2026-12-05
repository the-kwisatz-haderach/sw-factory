import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { prepareImplementerContext } from "./prepare.ts";

const factoryDir = resolve(import.meta.dirname, "../..");
let tmp: string;
const pathBefore = process.env["PATH"];

const git = (repo: string, ...args: string[]) =>
  execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...args], {
    encoding: "utf8",
  }).trim();

/** A repo with one commit on main and, if asked, an agent branch on top. */
function makeRepo(name: string, withBranch: boolean): { repo: string; main: string; head: string } {
  const repo = join(tmp, name);
  mkdirSync(repo);
  git(repo, "init", "-q", "-b", "main");
  writeFileSync(join(repo, "app.sh"), "one\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "base");
  const main = git(repo, "rev-parse", "HEAD");
  if (!withBranch) return { repo, main, head: main };
  git(repo, "checkout", "-qb", "agent/issue-3");
  writeFileSync(join(repo, "app.sh"), "one\ntwo\n");
  git(repo, "commit", "-qam", "earlier work");
  return { repo, main, head: git(repo, "rev-parse", "HEAD") };
}

before(() => {
  tmp = realpathSync(mkdtempSync(join(tmpdir(), "implementer-prepare-test-")));
  // A stub gh for o/r: ticket 3 has one comment; PR 12 has a conversation
  // comment, no reviews, and two pages of inline comments.
  const bin = join(tmp, "bin");
  mkdirSync(bin);
  writeFileSync(
    join(bin, "gh"),
    `#!/usr/bin/env bash
case "$*" in
  "issue view 3 --repo o/r --json number,title,body,comments")
    echo '{"number":3,"title":"Add two","body":"Print two.","comments":[{"author":{"login":"owner"},"createdAt":"2026-12-01T00:00:00Z","body":"Please."}]}' ;;
  "api --paginate --slurp repos/o/r/issues/12/comments?per_page=100")
    echo '[[{"created_at":"2026-12-02T10:00:00Z","user":{"login":"owner"},"body":"Also three."}]]' ;;
  "api --paginate --slurp repos/o/r/pulls/12/reviews?per_page=100") echo '[[]]' ;;
  "api --paginate --slurp repos/o/r/pulls/12/comments?per_page=100")
    echo '[[{"created_at":"2026-12-02T09:00:00Z","user":{"login":"owner"},"path":"app.sh","line":2,"body":"Typo."}],[{"created_at":"2026-12-02T11:00:00Z","user":null,"path":"app.sh","line":null,"original_line":1,"body":"Old."}]]' ;;
  "pr view 12 --repo o/r --json number,title,url")
    echo '{"number":12,"title":"Add two","url":"https://example.test/pull/12"}' ;;
  "issue view 9 --repo o/r --json number,title,body,comments")
    echo '{"number":9,"title":"Count to three","body":"Slices: two, then three.","comments":[]}' ;;
  "api --paginate --slurp repos/o/r/issues/3/dependencies/blocked_by?per_page=100")
    echo '[[{"number":5,"title":"Add one","state":"closed","state_reason":"completed"},{"number":6,"title":"Add zero","state":"closed","state_reason":"not_planned"}]]' ;;
  "pr list --repo o/r --head agent/issue-5 --base agent/spec-9 --state merged --json number,title,body,url")
    echo '[{"number":15,"title":"Add one","body":"Prints one.\\n\\nCloses #5","url":"https://example.test/pull/15"}]' ;;
  "pr list --repo o/r --head agent/issue-6 --base agent/spec-9 --state merged --json number,title,body,url")
    echo '[]' ;;
  "api --paginate --slurp repos/o/r/issues/9/sub_issues?per_page=100")
    echo '[[{"number":5,"title":"Add one","state":"closed","state_reason":"completed"}],[{"number":3,"title":"Add two","state":"closed","state_reason":"completed"}]]' ;;
  "pr list --repo o/r --head agent/issue-3 --base agent/spec-9 --state merged --json number,title,body,url")
    echo '[{"number":16,"title":"Add two","body":"Prints two.\\n\\nCloses #3","url":"https://example.test/pull/16"}]' ;;
  *) echo "unexpected gh $*" >&2; exit 1 ;;
esac
`,
  );
  chmodSync(join(bin, "gh"), 0o755);
  process.env["PATH"] = `${bin}:${pathBefore}`;
});

after(() => {
  process.env["PATH"] = pathBefore;
  rmSync(tmp, { recursive: true, force: true });
});

test("a new ticket branches from the default branch and gets its run directory", async () => {
  const { repo, main } = makeRepo("fresh", false);
  const context = await prepareImplementerContext({
    factoryDir, repoDir: repo, repo: "o/r", ticket: 3, branch: "agent/issue-3", pr: undefined, spec: undefined,
  });

  assert.deepEqual(context, { baseSha: main, conflicts: [] });
  assert.equal(git(repo, "rev-parse", "--abbrev-ref", "HEAD"), "agent/issue-3");
  assert.equal(
    readFileSync(join(repo, ".factory-run/ticket.md"), "utf8"),
    "# #3: Add two\n\nPrint two.\n\n---\n\n**owner** commented on 2026-12-01T00:00:00Z:\n\nPlease.\n\n",
  );
  for (const file of ["pr.md", "spec.md", "blockers.md"]) {
    assert.equal(existsSync(join(repo, ".factory-run", file)), false, file);
  }
  assert.equal(existsSync(join(repo, ".factory-out")), true);
  assert.equal(git(repo, "status", "--porcelain", "--ignored=no"), "");
});

test("a sub-ticket branches from its spec's integration branch and gets the spec and its merged blockers' PRs", async () => {
  const { repo } = makeRepo("sub-ticket", false);
  // The workflow checks out the integration branch, which has the spec's
  // earlier sub-PRs on it.
  git(repo, "checkout", "-qb", "agent/spec-9");
  writeFileSync(join(repo, "app.sh"), "one\nzero\n");
  git(repo, "commit", "-qam", "Add one (#15)");
  const integrationTip = git(repo, "rev-parse", "HEAD");

  const context = await prepareImplementerContext({
    factoryDir, repoDir: repo, repo: "o/r", ticket: 3, branch: "agent/issue-3", pr: undefined, spec: 9,
  });

  assert.deepEqual(context, { baseSha: integrationTip, conflicts: [] });
  assert.equal(git(repo, "rev-parse", "--abbrev-ref", "HEAD"), "agent/issue-3");
  assert.equal(readFileSync(join(repo, ".factory-run/spec.md"), "utf8"), "# #9: Count to three\n\nSlices: two, then three.\n\n");
  assert.equal(
    readFileSync(join(repo, ".factory-run/blockers.md"), "utf8"),
    "# The blockers of #3, merged into `agent/spec-9`\n" +
      "\n---\n\n## #5: Add one, merged by PR #15: Add one\n\nhttps://example.test/pull/15\n\nPrints one.\n\nCloses #5\n" +
      "\n---\n\n## #6: Add zero, closed as not planned, with no merged PR\n",
  );
  assert.equal(git(repo, "status", "--porcelain", "--ignored=no"), "");
});

/**
 * A Building spec #9 as a finishing run finds it: its integration branch
 * `agent/spec-9`, checked out, holding its sub-PRs, and the default branch
 * moved on since it was cut by `onMain`'s commit.
 */
function finishingRepo(name: string, onMain: Record<string, string>): { repo: string; integrationTip: string; mainTip: string } {
  const { repo } = makeRepo(name, false);
  git(repo, "checkout", "-qb", "agent/spec-9");
  writeFileSync(join(repo, "app.sh"), "one\nzero\n");
  writeFileSync(join(repo, "notes.md"), "spec notes\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "Add one (#15)");
  const integrationTip = git(repo, "rev-parse", "HEAD");
  git(repo, "checkout", "-q", "main");
  for (const [path, content] of Object.entries(onMain)) writeFileSync(join(repo, path), content);
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "moved on");
  const mainTip = git(repo, "rev-parse", "HEAD");
  git(repo, "checkout", "-q", "agent/spec-9");
  return { repo, integrationTip, mainTip };
}

const finishSpec9 = (repo: string) =>
  prepareImplementerContext({
    factoryDir, repoDir: repo, repo: "o/r", ticket: 9, branch: "agent/spec-9", pr: undefined, spec: undefined,
    finish: { defaultRef: "main" },
  });

test("finishing a spec merges the default branch into its integration branch as claude[bot], and starts after the merge", async () => {
  const { repo, integrationTip, mainTip } = finishingRepo("finish", { "lib.sh": "lib\n" });

  const context = await finishSpec9(repo);

  const head = git(repo, "rev-parse", "HEAD");
  assert.deepEqual(context, { baseSha: head, conflicts: [] });
  assert.equal(git(repo, "rev-parse", "--abbrev-ref", "HEAD"), "agent/spec-9");
  // A merge commit on the integration tip, so the push is a fast-forward.
  assert.equal(git(repo, "log", "-1", "--format=%P%n%an <%ae>%n%s", "HEAD"),
    `${integrationTip} ${mainTip}\nclaude[bot] <209825114+claude[bot]@users.noreply.github.com>\nMerge main into agent/spec-9`);
  assert.equal(
    readFileSync(join(repo, ".factory-run/ticket.md"), "utf8"),
    "# #9: Count to three\n\nSlices: two, then three.\n\n",
  );
  assert.equal(
    readFileSync(join(repo, ".factory-run/sub-tickets.md"), "utf8"),
    "# The sub-tickets of #9, merged into `agent/spec-9`\n" +
      "\n---\n\n## #5: Add one, merged by PR #15: Add one\n\nhttps://example.test/pull/15\n\nPrints one.\n\nCloses #5\n" +
      "\n---\n\n## #3: Add two, merged by PR #16: Add two\n\nhttps://example.test/pull/16\n\nPrints two.\n\nCloses #3\n",
  );
  for (const file of ["spec.md", "blockers.md"]) assert.equal(existsSync(join(repo, ".factory-run", file)), false, file);
  assert.equal(git(repo, "status", "--porcelain", "--ignored=no"), "");
});

test("finishing a spec already up to date with the default branch makes no merge commit", async () => {
  const { repo } = finishingRepo("up-to-date", { "lib.sh": "lib\n" });
  git(repo, "merge", "-q", "--no-edit", "main");
  const merged = git(repo, "rev-parse", "HEAD");
  assert.deepEqual(await finishSpec9(repo), { baseSha: merged, conflicts: [] });
});

test("a conflicting merge lists the conflicting files and leaves the integration branch as it was", async () => {
  const { repo, integrationTip } = finishingRepo("conflict", { "app.sh": "one\nthree\n", "notes.md": "main notes\n", "lib.sh": "lib\n" });

  const context = await finishSpec9(repo);

  assert.deepEqual(context, { baseSha: integrationTip, conflicts: ["app.sh", "notes.md"] });
  assert.equal(git(repo, "rev-parse", "HEAD"), integrationTip);
  assert.equal(git(repo, "status", "--porcelain", "--ignored=no"), "");
  // No session runs, so it gets no run context.
  assert.equal(existsSync(join(repo, ".factory-run/ticket.md")), false);
});

test("commits are made as claude[bot]", async () => {
  const { repo } = makeRepo("identity", false);
  await prepareImplementerContext({
    factoryDir, repoDir: repo, repo: "o/r", ticket: 3, branch: "agent/issue-3", pr: undefined, spec: undefined,
  });
  assert.equal(execFileSync("git", ["-C", repo, "config", "user.name"], { encoding: "utf8" }), "claude[bot]\n");
  assert.equal(
    execFileSync("git", ["-C", repo, "config", "user.email"], { encoding: "utf8" }),
    "209825114+claude[bot]@users.noreply.github.com\n",
  );
});

test("continuing a PR stays on its branch, starts from its head and renders its feedback", async () => {
  const { repo, head } = makeRepo("continued", true);
  const context = await prepareImplementerContext({
    factoryDir, repoDir: repo, repo: "o/r", ticket: 3, branch: "agent/issue-3", pr: 12, spec: undefined,
  });

  assert.deepEqual(context, { baseSha: head, conflicts: [] });
  assert.equal(git(repo, "rev-parse", "--abbrev-ref", "HEAD"), "agent/issue-3");
  assert.equal(
    readFileSync(join(repo, ".factory-run/pr.md"), "utf8"),
    "# PR #12: Add two\n\nhttps://example.test/pull/12\n" +
      "\n---\n\n**owner** commented on `app.sh` line 2 on 2026-12-02T09:00:00Z:\n\nTypo.\n" +
      "\n---\n\n**owner** commented on 2026-12-02T10:00:00Z:\n\nAlso three.\n" +
      "\n---\n\n**ghost** commented on `app.sh` line 1 (outdated) on 2026-12-02T11:00:00Z:\n\nOld.\n\n",
  );
  assert.equal(git(repo, "status", "--porcelain"), "");
});
