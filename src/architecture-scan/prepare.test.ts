import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepareScanContext } from "./prepare.ts";

let tmp: string;
let origin: string;
const pathBefore = process.env["PATH"];

const git = (repo: string, ...args: string[]) =>
  execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...args], {
    encoding: "utf8",
  }).trim();

before(() => {
  tmp = realpathSync(mkdtempSync(join(tmpdir(), "scan-prepare-test-")));
  // An origin with three commits, so a shallow clone has history to miss.
  origin = join(tmp, "origin");
  mkdirSync(origin);
  git(origin, "init", "-q", "-b", "main");
  for (const n of ["one", "two", "three"]) {
    writeFileSync(join(origin, "app.sh"), `${n}\n`);
    git(origin, "add", "-A");
    git(origin, "commit", "-qm", n);
  }
  // A stub gh: o/r has 22 closed candidates, listed out of closing order;
  // empty/r has none.
  const closed = Array.from({ length: 22 }, (_, i) => ({
    number: i + 1,
    title: `Candidate ${i + 1}`,
    stateReason: i % 2 === 0 ? "NOT_PLANNED" : "COMPLETED",
    closedAt: `2026-11-${String(i + 1).padStart(2, "0")}T00:00:00Z`,
  })).reverse();
  [closed[0], closed[5]] = [closed[5]!, closed[0]!];
  const bin = join(tmp, "bin");
  mkdirSync(bin);
  writeFileSync(
    join(bin, "gh"),
    `#!/usr/bin/env bash
case "$*" in
  "issue list --repo o/r --label architecture-candidate --state closed --limit 1000 --json number,title,stateReason,closedAt")
    echo '${JSON.stringify(closed)}' ;;
  "issue list --repo empty/r --label architecture-candidate --state closed --limit 1000 --json number,title,stateReason,closedAt")
    echo '[]' ;;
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

test("a shallow checkout gets its full history", async () => {
  const repo = join(tmp, "shallow");
  execFileSync("git", ["clone", "-q", "--depth", "1", `file://${origin}`, repo]);
  assert.equal(git(repo, "rev-list", "--count", "HEAD"), "1");

  await prepareScanContext({ repoDir: repo, outDir: join(tmp, "out-shallow"), repo: "empty/r" });

  assert.equal(git(repo, "rev-parse", "--is-shallow-repository"), "false");
  assert.equal(git(repo, "rev-list", "--count", "HEAD"), "3");
});

test("a full checkout is left as it is, and the output directory is made empty", async () => {
  const repo = join(tmp, "full");
  execFileSync("git", ["clone", "-q", origin, repo]);
  const outDir = join(tmp, "out-full");

  const context = await prepareScanContext({ repoDir: repo, outDir, repo: "empty/r" });

  assert.deepEqual(context, { headSha: git(origin, "rev-parse", "HEAD"), closedCandidates: [] });
  assert.equal(git(repo, "rev-list", "--count", "HEAD"), "3");
  assert.deepEqual(readdirSync(outDir), []);
  assert.equal(git(repo, "status", "--porcelain", "--ignored"), "");
});

test("a stale candidates file from an earlier run is cleared", async () => {
  const repo = join(tmp, "rerun");
  execFileSync("git", ["clone", "-q", origin, repo]);
  const outDir = join(tmp, "out-rerun");
  mkdirSync(outDir);
  writeFileSync(join(outDir, "candidates.json"), '{"candidates":[]}');

  await prepareScanContext({ repoDir: repo, outDir, repo: "empty/r" });

  assert.equal(existsSync(join(outDir, "candidates.json")), false);
});

test("the last 20 closed candidates are read, most recently closed first", async () => {
  const repo = join(tmp, "closed");
  execFileSync("git", ["clone", "-q", origin, repo]);

  const { closedCandidates } = await prepareScanContext({ repoDir: repo, outDir: join(tmp, "out-closed"), repo: "o/r" });

  assert.equal(closedCandidates.length, 20);
  assert.deepEqual(closedCandidates.slice(0, 2), [
    { number: 22, title: "Candidate 22", reason: "completed" },
    { number: 21, title: "Candidate 21", reason: "not planned" },
  ]);
  assert.deepEqual(closedCandidates.at(-1), { number: 3, title: "Candidate 3", reason: "not planned" });
});
