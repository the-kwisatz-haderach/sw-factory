import { test } from "node:test";
import assert from "node:assert/strict";
import { scanSession } from "./session.ts";

const session = scanSession({ repoDir: "/work/repo", outDir: "/tmp/scan/out", factoryDir: "/tmp/factory" });

test("the prompt starts the architecture-scan skill with its output directory", () => {
  assert.equal(session.prompt, ["/factory:architecture-scan", "Output directory: /tmp/scan/out/", ""].join("\n"));
});

test("the scan runs on Opus", () => {
  assert.equal(session.model, "claude-opus-5-5");
});

test("the CLI loads the plugin, adds the output directory and allows reading, read-only git, sub-agents and Write", () => {
  assert.deepEqual(session.cliArgs, [
    "--plugin-dir", "/tmp/factory",
    "--add-dir", "/tmp/factory",
    "--add-dir", "/tmp/scan/out",
    "--append-system-prompt-file", "/tmp/factory/system.md",
    "--allowedTools",
    "Read,Glob,Grep,Skill,Agent,Task,TodoWrite,Write,Bash(git log:*),Bash(git show:*),Bash(git diff:*),Bash(git ls-files:*),Bash(git rev-parse:*),Bash(ls:*),Bash(wc:*)",
    "--disallowedTools", "Bash(git push:*),Bash(git commit:*),Bash(gh:*)",
  ]);
});

test("the whole checkout and the plugin are read-only; only the output directory is writable", () => {
  assert.deepEqual(session.readOnlyPaths, ["/tmp/factory", "/work/repo"]);
  assert.deepEqual(session.writablePaths, ["/tmp/scan/out"]);
});
