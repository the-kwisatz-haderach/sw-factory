// What the architecture scan's agent session is given (#49): the prompt, the
// model, the CLI's flags, and what the sandbox keeps read-only or writable.
import { join } from "node:path";
import type { ClosedCandidate } from "./prepare.ts";

export interface ScanSession {
  readonly prompt: string;
  readonly model: string;
  readonly cliArgs: readonly string[];
  readonly readOnlyPaths: readonly string[];
  readonly writablePaths: readonly string[];
}

// Reading, read-only git for the hot spots, skills and sub-agents, and Write
// for the candidates file. The read-only mount, not this list, is what keeps
// the agent from changing or committing the checkout; it holds no GitHub
// token to file issues with. Anything not listed is denied (`dontAsk`).
const ALLOWED_TOOLS = [
  "Read", "Glob", "Grep", "Skill", "Agent", "Task", "TodoWrite", "Write",
  "Bash(git log:*)", "Bash(git show:*)", "Bash(git diff:*)", "Bash(git ls-files:*)",
  "Bash(git rev-parse:*)", "Bash(ls:*)", "Bash(wc:*)",
];
const DISALLOWED_TOOLS = ["Bash(git push:*)", "Bash(git commit:*)", "Bash(gh:*)"];

export function scanSession(
  dirs: {
    readonly repoDir: string;
    /** Outside the checkout, since the checkout is read-only whole. */
    readonly outDir: string;
    readonly factoryDir: string;
  },
  /** The most recently closed first, for the agent not to re-suggest. */
  closed: readonly ClosedCandidate[],
): ScanSession {
  return {
    prompt: [
      "/factory:architecture-scan",
      `Output directory: ${dirs.outDir}/`,
      ...(closed.length === 0
        ? ["Closed candidates: none"]
        : [
            "Closed candidates (most recently closed first):",
            ...closed.map((c) => `- #${c.number} ${c.title} (${c.reason})`),
          ]),
      "",
    ].join("\n"),
    // Judging depth across a whole codebase gets the strongest model (#49).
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
    // The checkout whole, its git dir included: the scan reads, it never
    // commits. Under seatbelt a read-only path's subpaths can't be reopened,
    // so the output directory lives outside it.
    readOnlyPaths: [dirs.factoryDir, dirs.repoDir],
    writablePaths: [dirs.outDir],
  };
}
