import { test } from "node:test";
import assert from "node:assert/strict";
import { decomposeSession } from "./session.ts";

const dirs = { repoDir: "/work/repo", outDir: "/tmp/decompose/out", factoryDir: "/tmp/factory" };
const thread = "# #40: Export reports\n\nBody.\n\n---\n\n**owner** commented:\n\nPer team.\n\n";
const open = [
  { number: 7, title: "Add a CSV helper" },
  { number: 41, title: "Fix the report total" },
];
const session = decomposeSession(dirs, 40, thread, open);

test("the prompt starts the decompose skill with its output directory, the spec, every other open ticket's title and the spec's whole thread", () => {
  assert.equal(
    session.prompt,
    [
      "/factory:decompose",
      "Output directory: /tmp/decompose/out/",
      "Spec: #40",
      "",
      "=== Open tickets ===",
      "",
      "#7: Add a CSV helper",
      "#41: Fix the report total",
      "",
      "=== Spec #40 ===",
      "",
      "# #40: Export reports",
      "",
      "Body.",
      "",
      "---",
      "",
      "**owner** commented:",
      "",
      "Per team.",
      "",
    ].join("\n"),
  );
});

test("decompose runs on Opus", () => {
  assert.equal(session.model, "claude-opus-5-5");
});

// The skill holds the whole procedure and calls no other skill, so the
// session gets no Skill tool, nor sub-agents that could call one.
test("the CLI loads the plugin, adds the output directory and allows reading, read-only git and Write: no skills, no sub-agents", () => {
  assert.deepEqual(session.cliArgs, [
    "--plugin-dir", "/tmp/factory",
    "--add-dir", "/tmp/factory",
    "--add-dir", "/tmp/decompose/out",
    "--append-system-prompt-file", "/tmp/factory/system.md",
    "--allowedTools",
    "Read,Glob,Grep,TodoWrite,Write,Bash(git log:*),Bash(git show:*),Bash(git diff:*),Bash(git ls-files:*),Bash(git rev-parse:*),Bash(ls:*),Bash(wc:*)",
    "--disallowedTools", "Bash(git push:*),Bash(git commit:*),Bash(gh:*)",
  ]);
});

test("the whole checkout and the plugin are read-only; only the output directory is writable", () => {
  assert.deepEqual(session.readOnlyPaths, ["/tmp/factory", "/work/repo"]);
  assert.deepEqual(session.writablePaths, ["/tmp/decompose/out"]);
});
