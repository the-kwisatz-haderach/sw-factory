import { test } from "node:test";
import assert from "node:assert/strict";
import { exploreSession } from "./session.ts";

const dirs = { repoDir: "/work/repo", outDir: "/tmp/explore/out", factoryDir: "/tmp/factory" };
const threads = ["# #4: Totals are off\n\nBody.\n\n---\n\n**owner** commented:\n\nAn answer.\n\n", "# #9: Ticket 9\n\nBody 9.\n\n"];
const open = [
  { number: 3, title: "Round totals per line" },
  { number: 4, title: "Totals are off" },
  { number: 9, title: "Ticket 9" },
];
const session = exploreSession(dirs, [4, 9], threads, open);

test("the prompt starts the explore skill with its output directory, the batch, every open ticket's title and each batched ticket's whole thread", () => {
  assert.equal(
    session.prompt,
    [
      "/factory:explore",
      "Output directory: /tmp/explore/out/",
      "Batch: #4, #9",
      "",
      "=== Open tickets ===",
      "",
      "#3: Round totals per line",
      "#4: Totals are off",
      "#9: Ticket 9",
      "",
      "=== Ticket #4 ===",
      "",
      "# #4: Totals are off",
      "",
      "Body.",
      "",
      "---",
      "",
      "**owner** commented:",
      "",
      "An answer.",
      "",
      "=== Ticket #9 ===",
      "",
      "# #9: Ticket 9",
      "",
      "Body 9.",
      "",
    ].join("\n"),
  );
});

test("explore runs on Opus", () => {
  assert.equal(session.model, "claude-opus-5-5");
});

// The skill holds the whole procedure and calls no other skill, so the
// session gets no Skill tool, nor sub-agents that could call one.
test("the CLI loads the plugin, adds the output directory and allows reading, read-only git and Write: no skills, no sub-agents", () => {
  assert.deepEqual(session.cliArgs, [
    "--plugin-dir", "/tmp/factory",
    "--add-dir", "/tmp/factory",
    "--add-dir", "/tmp/explore/out",
    "--append-system-prompt-file", "/tmp/factory/system.md",
    "--allowedTools",
    "Read,Glob,Grep,TodoWrite,Write,Bash(git log:*),Bash(git show:*),Bash(git diff:*),Bash(git ls-files:*),Bash(git rev-parse:*),Bash(ls:*),Bash(wc:*)",
    "--disallowedTools", "Bash(git push:*),Bash(git commit:*),Bash(gh:*)",
  ]);
});

test("the whole checkout and the plugin are read-only; only the output directory is writable", () => {
  assert.deepEqual(session.readOnlyPaths, ["/tmp/factory", "/work/repo"]);
  assert.deepEqual(session.writablePaths, ["/tmp/explore/out"]);
});
