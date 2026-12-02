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
    factoryDir, repoDir: repo, repo: "o/r", ticket: 3, branch: "agent/issue-3", pr: undefined,
  });

  assert.deepEqual(context, { baseSha: main });
  assert.equal(git(repo, "rev-parse", "--abbrev-ref", "HEAD"), "agent/issue-3");
  assert.equal(
    readFileSync(join(repo, ".factory-run/ticket.md"), "utf8"),
    "# #3: Add two\n\nPrint two.\n\n---\n\n**owner** commented on 2026-12-01T00:00:00Z:\n\nPlease.\n\n",
  );
  assert.equal(existsSync(join(repo, ".factory-run/pr.md")), false);
  assert.equal(existsSync(join(repo, ".factory-out")), true);
  assert.equal(git(repo, "status", "--porcelain", "--ignored=no"), "");
});

test("commits are made as claude[bot]", async () => {
  const { repo } = makeRepo("identity", false);
  await prepareImplementerContext({
    factoryDir, repoDir: repo, repo: "o/r", ticket: 3, branch: "agent/issue-3", pr: undefined,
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
    factoryDir, repoDir: repo, repo: "o/r", ticket: 3, branch: "agent/issue-3", pr: 12,
  });

  assert.deepEqual(context, { baseSha: head });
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
