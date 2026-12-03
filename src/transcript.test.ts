import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { TRANSCRIPT_FILE, toTranscript } from "./transcript.ts";

const at = new Date("2026-12-02T10:00:00.123Z");

test("each stream-json message becomes one element, in order", () => {
  const transcript = toTranscript([
    { text: '{"type":"system","subtype":"init"}', receivedAt: at },
    { text: '{"type":"assistant","message":{"id":"m1"},"timestamp":"2026-12-02T09:59:59.000Z"}', receivedAt: at },
    { text: '{"type":"result","subtype":"success","num_turns":1}', receivedAt: at },
  ]);
  assert.deepEqual(transcript, [
    { type: "system", subtype: "init", timestamp: "2026-12-02T10:00:00.123Z" },
    { type: "assistant", message: { id: "m1" }, timestamp: "2026-12-02T09:59:59.000Z" },
    { type: "result", subtype: "success", num_turns: 1, timestamp: "2026-12-02T10:00:00.123Z" },
  ]);
});

test("lines that aren't a JSON object are dropped", () => {
  const transcript = toTranscript([
    { text: "", receivedAt: at },
    { text: "Warning: something on stdout", receivedAt: at },
    { text: '{"type":"assistant"', receivedAt: at },
    { text: "[1,2]", receivedAt: at },
    { text: '"a string"', receivedAt: at },
    { text: '  {"type":"user"}  ', receivedAt: at },
  ]);
  assert.deepEqual(transcript, [{ type: "user", timestamp: "2026-12-02T10:00:00.123Z" }]);
});

test("a timestamp that isn't a string is replaced by the arrival time", () => {
  const transcript = toTranscript([{ text: '{"type":"user","timestamp":17}', receivedAt: at }]);
  assert.deepEqual(transcript, [{ type: "user", timestamp: "2026-12-02T10:00:00.123Z" }]);
});

// The entrypoint writes the transcript where the workflow's steps read and
// upload it. The name is defined once, in TRANSCRIPT_FILE.
const root = resolve(import.meta.dirname, "..");

test("every workflow step that reads or uploads the transcript names TRANSCRIPT_FILE", () => {
  assert.equal(TRANSCRIPT_FILE, "claude-execution-output.json");
  for (const task of ["implementer", "review", "architecture-scan"]) {
    const workflow = readFileSync(resolve(root, `.github/workflows/${task}.yml`), "utf8");
    const named = [...workflow.matchAll(/^ +EXECUTION_FILE: (.*)$/gm)].map((m) => m[1]);
    const upload = /- name: Upload the transcript\n[\s\S]*?^ +path: (.*)$/m.exec(workflow)?.[1];
    assert.ok(named.length > 0, `${task}: no step reads the transcript`);
    for (const path of [...named, upload]) {
      assert.equal(path, `\${{ runner.temp }}/${TRANSCRIPT_FILE}`, task);
    }
  }
});

test("no other module or workflow line spells out the transcript's name", () => {
  const files = [
    ...["implementer", "review", "architecture-scan"].map((task) => `src/${task}/main.ts`),
    ...readdirSync(resolve(root, ".github/workflows")).map((f) => `.github/workflows/${f}`),
  ];
  for (const file of files) {
    const lines = readFileSync(resolve(root, file), "utf8").split("\n");
    const stray = lines.filter(
      (line) => line.includes(TRANSCRIPT_FILE) && !/^ +(EXECUTION_FILE|path): /.test(line),
    );
    assert.deepEqual(stray, [], file);
  }
});
