// What the decompose task's agent session is given (#83): the prompt and the
// model; the flags and mounts are every reading session's (reading-session.ts).
import { type OpenTicket, openTicketsSection } from "../open-tickets.ts";
import { type ReadingDirs, type ReadingSession, readingSession } from "../reading-session.ts";

export type DecomposeSession = ReadingSession;

export function decomposeSession(
  dirs: ReadingDirs,
  spec: number,
  /** The spec's thread as Markdown. */
  thread: string,
  /** Every other open ticket, so a slice doesn't redo one. */
  openTickets: readonly OpenTicket[],
): DecomposeSession {
  const prompt = [
    "/factory:decompose",
    `Output directory: ${dirs.outDir}/`,
    `Spec: #${spec}`,
    "",
    ...openTicketsSection(openTickets),
    `=== Spec #${spec} ===`,
    "",
    thread.trimEnd(),
    "",
  ].join("\n");
  // Slicing a spec against a codebase gets the strongest model.
  return readingSession(dirs, prompt, "claude-opus-5-5");
}
