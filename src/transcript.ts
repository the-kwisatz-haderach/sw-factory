// The agent's transcript, in the shape claude-code-action wrote as its
// execution file: a JSON array of the run's SDK messages. `scripts/usage-
// limited`, `auth-failed`, `run-figures`, `run-summary`, `transcript-digest`
// and `scripts/langfuse` read that shape, so the CLI's stream-json output
// (one message per line) is converted into it rather than the readers changed.

/**
 * The transcript's file name, in $RUNNER_TEMP: each entrypoint writes it there
 * and its workflow's steps read and upload it (the contract test checks each
 * workflow names this).
 */
export const TRANSCRIPT_FILE = "claude-execution-output.json";

/** One line of the CLI's stdout, and when the entrypoint read it. */
export interface StreamLine {
  readonly text: string;
  readonly receivedAt: Date;
}

export type TranscriptMessage = Record<string, unknown> & { timestamp: string };

/**
 * One element per stdout line that is a JSON object, in order; anything else
 * (a warning, a cut-off line) is dropped. Every message gets a string
 * `timestamp`, which the Langfuse payloads time each span by: the CLI's own
 * where it gives one, else when the line arrived.
 */
export function toTranscript(lines: readonly StreamLine[]): TranscriptMessage[] {
  const transcript: TranscriptMessage[] = [];
  for (const { text, receivedAt } of lines) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      continue;
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) continue;
    const message = parsed as Record<string, unknown>;
    const timestamp =
      typeof message["timestamp"] === "string" ? message["timestamp"] : receivedAt.toISOString();
    transcript.push({ ...message, timestamp });
  }
  return transcript;
}
