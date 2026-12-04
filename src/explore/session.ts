// What the explore task's agent session is given (#69): the prompt, the
// model, the CLI's flags, and what the sandbox keeps read-only or writable.
import { join } from "node:path";
import type { OpenTicket } from "./prepare.ts";

export interface ExploreSession {
  readonly prompt: string;
  readonly model: string;
  readonly cliArgs: readonly string[];
  readonly readOnlyPaths: readonly string[];
  readonly writablePaths: readonly string[];
}

// Reading, read-only git, and Write for the findings file: the architecture
// scan's list without Skill, Agent and Task, since the explore skill holds
// the whole procedure and calls no other skill, nor sub-agents that could.
// The read-only mount, not this list, is what keeps the agent from changing
// or committing the checkout; it holds no GitHub token to comment or label
// with. Anything not listed is denied (`dontAsk`).
const ALLOWED_TOOLS = [
  "Read", "Glob", "Grep", "TodoWrite", "Write",
  "Bash(git log:*)", "Bash(git show:*)", "Bash(git diff:*)", "Bash(git ls-files:*)",
  "Bash(git rev-parse:*)", "Bash(ls:*)", "Bash(wc:*)",
];
const DISALLOWED_TOOLS = ["Bash(git push:*)", "Bash(git commit:*)", "Bash(gh:*)"];

export function exploreSession(
  dirs: {
    readonly repoDir: string;
    /** Outside the checkout, since the checkout is read-only whole. */
    readonly outDir: string;
    readonly factoryDir: string;
  },
  batch: readonly number[],
  /** Each batched ticket's thread as Markdown, in batch order. */
  threads: readonly string[],
  /** Every open ticket, so a duplicate is judged against the whole backlog. */
  openTickets: readonly OpenTicket[],
): ExploreSession {
  return {
    prompt: [
      "/factory:explore",
      `Output directory: ${dirs.outDir}/`,
      `Batch: ${batch.map((t) => `#${t}`).join(", ")}`,
      "",
      "=== Open tickets ===",
      "",
      ...openTickets.map((t) => `#${t.number}: ${t.title}`),
      "",
      ...batch.flatMap((t, i) => [`=== Ticket #${t} ===`, "", (threads[i] ?? "").trimEnd(), ""]),
    ].join("\n"),
    // Judging merit and ADR fit across a codebase gets the strongest model.
    model: "claude-opus-5-5",
    cliArgs: [
      "--plugin-dir", dirs.factoryDir,
      "--add-dir", dirs.factoryDir,
      // Outside the working directory, so Write needs it added.
      "--add-dir", dirs.outDir,
      "--append-system-prompt-file", join(dirs.factoryDir, "system.md"),
      "--allowedTools", ALLOWED_TOOLS.join(","),
      "--disallowedTools", DISALLOWED_TOOLS.join(","),
    ],
    // The checkout whole, its git dir included: explore reads, it never
    // commits. Under seatbelt a read-only path's subpaths can't be reopened,
    // so the output directory lives outside it.
    readOnlyPaths: [dirs.factoryDir, dirs.repoDir],
    writablePaths: [dirs.outDir],
  };
}
