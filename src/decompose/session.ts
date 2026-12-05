// What the decompose task's agent session is given (#83): the prompt, the
// model, the CLI's flags, and what the sandbox keeps read-only or writable.
import { join } from "node:path";
import type { OpenTicket } from "./prepare.ts";

export interface DecomposeSession {
  readonly prompt: string;
  readonly model: string;
  readonly cliArgs: readonly string[];
  readonly readOnlyPaths: readonly string[];
  readonly writablePaths: readonly string[];
}

// Reading, read-only git, and Write for the tickets file: explore's list, for
// the same reasons. The decompose skill holds the whole procedure and calls
// no other skill, nor sub-agents that could. The read-only mount, not this
// list, is what keeps the agent from changing or committing the checkout; it
// holds no GitHub token to file, comment or label with. Anything not listed
// is denied (`dontAsk`).
const ALLOWED_TOOLS = [
  "Read", "Glob", "Grep", "TodoWrite", "Write",
  "Bash(git log:*)", "Bash(git show:*)", "Bash(git diff:*)", "Bash(git ls-files:*)",
  "Bash(git rev-parse:*)", "Bash(ls:*)", "Bash(wc:*)",
];
const DISALLOWED_TOOLS = ["Bash(git push:*)", "Bash(git commit:*)", "Bash(gh:*)"];

export function decomposeSession(
  dirs: {
    readonly repoDir: string;
    /** Outside the checkout, since the checkout is read-only whole. */
    readonly outDir: string;
    readonly factoryDir: string;
  },
  spec: number,
  /** The spec's thread as Markdown. */
  thread: string,
  /** Every other open ticket, so a slice doesn't redo one. */
  openTickets: readonly OpenTicket[],
): DecomposeSession {
  return {
    prompt: [
      "/factory:decompose",
      `Output directory: ${dirs.outDir}/`,
      `Spec: #${spec}`,
      "",
      "=== Open tickets ===",
      "",
      ...openTickets.map((t) => `#${t.number}: ${t.title}`),
      "",
      `=== Spec #${spec} ===`,
      "",
      thread.trimEnd(),
      "",
    ].join("\n"),
    // Slicing a spec against a codebase gets the strongest model.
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
    // The checkout whole, its git dir included: decompose reads, it never
    // commits. Under seatbelt a read-only path's subpaths can't be reopened,
    // so the output directory lives outside it.
    readOnlyPaths: [dirs.factoryDir, dirs.repoDir],
    writablePaths: [dirs.outDir],
  };
}
