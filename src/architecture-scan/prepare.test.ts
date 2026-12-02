import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepareScanContext } from "./prepare.ts";

let tmp: string;
let origin: string;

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
});

after(() => {
  rmSync(tmp, { recursive: true, force: true });
});

test("a shallow checkout gets its full history", async () => {
  const repo = join(tmp, "shallow");
  execFileSync("git", ["clone", "-q", "--depth", "1", `file://${origin}`, repo]);
  assert.equal(git(repo, "rev-list", "--count", "HEAD"), "1");

  await prepareScanContext({ repoDir: repo, outDir: join(tmp, "out-shallow") });

  assert.equal(git(repo, "rev-parse", "--is-shallow-repository"), "false");
  assert.equal(git(repo, "rev-list", "--count", "HEAD"), "3");
});

test("a full checkout is left as it is, and the output directory is made empty", async () => {
  const repo = join(tmp, "full");
  execFileSync("git", ["clone", "-q", origin, repo]);
  const outDir = join(tmp, "out-full");

  const context = await prepareScanContext({ repoDir: repo, outDir });

  assert.deepEqual(context, { headSha: git(origin, "rev-parse", "HEAD") });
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

  await prepareScanContext({ repoDir: repo, outDir });

  assert.equal(existsSync(join(outDir, "candidates.json")), false);
});
