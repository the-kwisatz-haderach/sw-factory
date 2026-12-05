// What the explore task's agent session is given (#69): the prompt and the
// model; the flags and mounts are every reading session's (reading-session.ts).
import { type OpenTicket, openTicketsSection } from "../open-tickets.ts";
import { type ReadingDirs, type ReadingSession, readingSession } from "../reading-session.ts";

export type ExploreSession = ReadingSession;

export function exploreSession(
  dirs: ReadingDirs,
  batch: readonly number[],
  /** Each batched ticket's thread as Markdown, in batch order. */
  threads: readonly string[],
  /** Every open ticket, so a duplicate is judged against the whole backlog. */
  openTickets: readonly OpenTicket[],
): ExploreSession {
  const prompt = [
    "/factory:explore",
    `Output directory: ${dirs.outDir}/`,
    `Batch: ${batch.map((t) => `#${t}`).join(", ")}`,
    "",
    ...openTicketsSection(openTickets),
    ...batch.flatMap((t, i) => [`=== Ticket #${t} ===`, "", (threads[i] ?? "").trimEnd(), ""]),
  ].join("\n");
  // Judging merit and ADR fit across a codebase gets the strongest model.
  return readingSession(dirs, prompt, "claude-opus-5-5");
}
