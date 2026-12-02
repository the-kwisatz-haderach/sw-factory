// What the review's agent session is given (docs/factory-design.md §8): the
// prompt, the model, the CLI's flags and what the sandbox keeps read-only.
import { join } from "node:path";

/** The prepared inputs, written by the entrypoint; read-only to the agent. */
export const RUN_DIR = ".factory-run";
/** `review.json` and `outcome.json`, the only files the agent hands on. */
export const OUT_DIR = ".factory-out";

export interface ReviewTarget {
  readonly pr: number;
  readonly ticket: number;
  readonly mergeBase: string;
  readonly baseRef: string;
  readonly headSha: string;
}

export interface ReviewSession {
  readonly prompt: string;
  readonly model: string;
  readonly cliArgs: readonly string[];
  readonly readOnlyPaths: readonly string[];
}

// Reading, read-only git, skills and sub-agents, and Write for the two output
// files: the sandbox, not this list, is what keeps writes out of the run
// directory and the plugin. Anything not listed is denied (`dontAsk`).
const ALLOWED_TOOLS = [
  "Read", "Glob", "Grep", "Skill", "Agent", "Task", "TodoWrite", "Write",
  "Bash(git diff:*)", "Bash(git log:*)", "Bash(git show:*)", "Bash(git status:*)",
  "Bash(git rev-parse:*)", "Bash(git merge-base:*)", "Bash(ls:*)",
];
const DISALLOWED_TOOLS = ["Bash(git push:*)", "Bash(git commit:*)", "Bash(gh:*)"];

export function reviewSession(
  target: ReviewTarget,
  dirs: { readonly repoDir: string; readonly gitDir: string; readonly factoryDir: string },
): ReviewSession {
  return {
    prompt: [
      "/factory:review",
      `PR: #${target.pr}`,
      `Ticket: #${target.ticket}`,
      `Base: ${target.mergeBase} (merge-base with ${target.baseRef})`,
      `Head: ${target.headSha}`,
      `Run directory: ${RUN_DIR}/`,
      `Output directory: ${OUT_DIR}/`,
      "",
    ].join("\n"),
    // On the default model (Sonnet) the review skipped its parallel
    // sub-agents and reviewed alone (§8, #29).
    model: "claude-opus-5-5",
    cliArgs: [
      "--plugin-dir", dirs.factoryDir,
      "--add-dir", dirs.factoryDir,
      "--append-system-prompt-file", join(dirs.factoryDir, "system.md"),
      "--allowedTools", ALLOWED_TOOLS.join(","),
      "--disallowedTools", DISALLOWED_TOOLS.join(","),
    ],
    // The git dir too: later steps run git in this checkout with tokens.
    readOnlyPaths: [dirs.factoryDir, join(dirs.repoDir, RUN_DIR), dirs.gitDir],
  };
}
