import { test } from "node:test";
import assert from "node:assert/strict";
import { implementerSession } from "./session.ts";

const dirs = { repoDir: "/work/repo", factoryDir: "/tmp/factory" };

test("the prompt starts the implementer skill with the run's context", () => {
  assert.equal(
    implementerSession({ ticket: 3, pr: undefined, spec: undefined }, dirs).prompt,
    [
      "/factory:implementer",
      "Ticket: #3",
      "Spec: none",
      "Open PR: none",
      "Run directory: .factory-run/",
      "Output directory: .factory-out/",
      "",
    ].join("\n"),
  );
});

test("the prompt names the open PR the run continues", () => {
  assert.match(implementerSession({ ticket: 3, pr: 12, spec: undefined }, dirs).prompt, /^Open PR: #12$/m);
});

test("the prompt names a sub-ticket's spec and the integration branch it builds on", () => {
  assert.match(
    implementerSession({ ticket: 3, pr: undefined, spec: 9 }, dirs).prompt,
    /^Spec: #9, built on `agent\/spec-9`$/m,
  );
});

test("the prompt says a finishing run finishes the spec on its integration branch", () => {
  const prompt = implementerSession({ ticket: 9, pr: undefined, spec: undefined, finishing: true }, dirs).prompt;
  assert.match(prompt, /^Ticket: #9$/m);
  assert.match(prompt, /^Spec: #9, finishing on `agent\/spec-9` into the default branch$/m);
});

test("the implementer runs on Opus", () => {
  assert.equal(implementerSession({ ticket: 3, pr: undefined, spec: undefined }, dirs).model, "claude-opus-5-5");
});

test("the CLI loads the plugin and allows the file tools, Bash, skills and sub-agents", () => {
  assert.deepEqual(implementerSession({ ticket: 3, pr: undefined, spec: undefined }, dirs).cliArgs, [
    "--plugin-dir", "/tmp/factory",
    "--add-dir", "/tmp/factory",
    "--append-system-prompt-file", "/tmp/factory/system.md",
    "--allowedTools", "Read,Glob,Grep,Edit,MultiEdit,Write,Bash,Skill,Agent,Task,TodoWrite",
  ]);
});

test("the plugin and the run directory are read-only; the git dir is not", () => {
  assert.deepEqual(implementerSession({ ticket: 3, pr: undefined, spec: undefined }, dirs).readOnlyPaths, [
    "/tmp/factory",
    "/work/repo/.factory-run",
  ]);
});
