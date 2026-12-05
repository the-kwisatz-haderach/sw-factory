import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { prepareDecomposeContext } from "./prepare.ts";

const FACTORY_DIR = resolve(import.meta.dirname, "../..");
let tmp: string;
let repo: string;
const pathBefore = process.env["PATH"];

const git = (dir: string, ...args: string[]) =>
  execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { encoding: "utf8" }).trim();

before(() => {
  tmp = realpathSync(mkdtempSync(join(tmpdir(), "decompose-prepare-test-")));
  repo = join(tmp, "repo");
  mkdirSync(repo);
  git(repo, "init", "-q", "-b", "main");
  writeFileSync(join(repo, "app.sh"), "one\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "one");

  // A stub gh: spec #40 of o/r, with an earlier hand-back and the owner's
  // answer; and o/r's open tickets, the spec's own included.
  const spec = {
    number: 40,
    title: "Export reports",
    body: "## Problem Statement\n\nReports can't be exported.",
    comments: [
      { author: { login: "github-actions" }, createdAt: "2026-11-03T11:00:00Z", body: "## Not decomposed\n\nPer user or per team?" },
      { author: { login: "owner" }, createdAt: "2026-11-03T12:00:00Z", body: "Per team." },
    ],
  };
  const open = [
    { number: 41, title: "Fix the report total" },
    { number: 40, title: "Export reports" },
    { number: 7, title: "Add a CSV helper" },
  ];
  const fixtures = join(tmp, "gh");
  mkdirSync(fixtures);
  writeFileSync(join(fixtures, "40.json"), JSON.stringify(spec));
  writeFileSync(join(fixtures, "open.json"), JSON.stringify(open));
  const bin = join(tmp, "bin");
  mkdirSync(bin);
  writeFileSync(
    join(bin, "gh"),
    `#!/usr/bin/env bash
case "$*" in
  "issue view 40 --repo o/r --json number,title,body,comments") cat "${fixtures}/40.json" ;;
  "issue list --state open --limit 1000 --json number,title --repo o/r") cat "${fixtures}/open.json" ;;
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

const prepare = (outDir: string) =>
  prepareDecomposeContext({ repoDir: repo, outDir, repo: "o/r", factoryDir: FACTORY_DIR, spec: 40 });

test("the spec's whole thread is read, an earlier hand-back and the owner's answer included", async () => {
  const context = await prepare(join(tmp, "out"));
  assert.equal(context.headSha, git(repo, "rev-parse", "HEAD"));
  assert.equal(
    context.thread,
    [
      "# #40: Export reports",
      "",
      "## Problem Statement",
      "",
      "Reports can't be exported.",
      "",
      "---",
      "",
      "**github-actions** commented on 2026-11-03T11:00:00Z:",
      "",
      "## Not decomposed",
      "",
      "Per user or per team?",
      "",
      "---",
      "",
      "**owner** commented on 2026-11-03T12:00:00Z:",
      "",
      "Per team.",
      "",
      "",
    ].join("\n"),
  );
});

test("every other open ticket's number and title is read, so a slice doesn't redo an open ticket", async () => {
  const context = await prepare(join(tmp, "out-open"));
  assert.deepEqual(context.openTickets, [
    { number: 7, title: "Add a CSV helper" },
    { number: 41, title: "Fix the report total" },
  ]);
});

test("a stale tickets file from an earlier run is cleared", async () => {
  const outDir = join(tmp, "out-rerun");
  mkdirSync(outDir);
  writeFileSync(join(outDir, "tickets.json"), '{"tickets":[]}');
  await prepare(outDir);
  assert.equal(existsSync(join(outDir, "tickets.json")), false);
  assert.deepEqual(readdirSync(outDir), []);
});
