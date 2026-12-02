import { test } from "node:test";
import assert from "node:assert/strict";
import { reviewSession } from "./session.ts";

const session = reviewSession(
  { pr: 7, ticket: 3, mergeBase: "abc123", baseRef: "main", headSha: "def456" },
  { repoDir: "/work/repo", gitDir: "/work/repo/.git", factoryDir: "/tmp/factory" },
);

test("the prompt starts the review skill with the run's context", () => {
  assert.equal(
    session.prompt,
    [
      "/factory:review",
      "PR: #7",
      "Ticket: #3",
      "Base: abc123 (merge-base with main)",
      "Head: def456",
      "Run directory: .factory-run/",
      "Output directory: .factory-out/",
      "",
    ].join("\n"),
  );
});

test("the review runs on Opus", () => {
  assert.equal(session.model, "claude-opus-5-5");
});

test("the CLI loads the plugin and allows only reading, writing, read-only git and sub-agents", () => {
  assert.deepEqual(session.cliArgs, [
    "--plugin-dir", "/tmp/factory",
    "--add-dir", "/tmp/factory",
    "--append-system-prompt-file", "/tmp/factory/system.md",
    "--allowedTools",
    "Read,Glob,Grep,Skill,Agent,Task,TodoWrite,Write,Bash(git diff:*),Bash(git log:*),Bash(git show:*),Bash(git status:*),Bash(git rev-parse:*),Bash(git merge-base:*),Bash(ls:*)",
    "--disallowedTools", "Bash(git push:*),Bash(git commit:*),Bash(gh:*)",
  ]);
});

test("the plugin, the run directory and the git dir are read-only in the sandbox", () => {
  assert.deepEqual(session.readOnlyPaths, ["/tmp/factory", "/work/repo/.factory-run", "/work/repo/.git"]);
});
