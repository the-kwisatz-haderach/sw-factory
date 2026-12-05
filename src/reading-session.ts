// What a reading task's agent session is given beyond its prompt and model:
// the CLI's flags and what the sandbox keeps read-only or writable. Explore
// (#69) and decompose (#83) both read the checkout and write one file to an
// output directory outside it; neither commits.
import { join } from "node:path";

export interface ReadingSession {
  readonly prompt: string;
  readonly model: string;
  readonly cliArgs: readonly string[];
  readonly readOnlyPaths: readonly string[];
  readonly writablePaths: readonly string[];
}

export interface ReadingDirs {
  readonly repoDir: string;
  /** Outside the checkout, since the checkout is read-only whole. */
  readonly outDir: string;
  readonly factoryDir: string;
}

// Reading, read-only git, and Write for the output file: the architecture
// scan's list without Skill, Agent and Task, since each task skill holds its
// whole procedure and calls no other skill, nor sub-agents that could. The
// read-only mount, not this list, is what keeps the agent from changing or
// committing the checkout; it holds no GitHub token to file, comment or
// label with. Anything not listed is denied (`dontAsk`).
const ALLOWED_TOOLS = [
  "Read", "Glob", "Grep", "TodoWrite", "Write",
  "Bash(git log:*)", "Bash(git show:*)", "Bash(git diff:*)", "Bash(git ls-files:*)",
  "Bash(git rev-parse:*)", "Bash(ls:*)", "Bash(wc:*)",
];
const DISALLOWED_TOOLS = ["Bash(git push:*)", "Bash(git commit:*)", "Bash(gh:*)"];

export function readingSession(dirs: ReadingDirs, prompt: string, model: string): ReadingSession {
  return {
    prompt,
    model,
    cliArgs: [
      "--plugin-dir", dirs.factoryDir,
      "--add-dir", dirs.factoryDir,
      // Outside the working directory, so Write needs it added.
      "--add-dir", dirs.outDir,
      "--append-system-prompt-file", join(dirs.factoryDir, "system.md"),
      "--allowedTools", ALLOWED_TOOLS.join(","),
      "--disallowedTools", DISALLOWED_TOOLS.join(","),
    ],
    // The checkout whole, its git dir included: the agent reads, it never
    // commits. Under seatbelt a read-only path's subpaths can't be reopened,
    // so the output directory lives outside it.
    readOnlyPaths: [dirs.factoryDir, dirs.repoDir],
    writablePaths: [dirs.outDir],
  };
}
