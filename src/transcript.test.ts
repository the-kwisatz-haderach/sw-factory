import { test } from "node:test";
import assert from "node:assert/strict";
import { toTranscript } from "./transcript.ts";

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
