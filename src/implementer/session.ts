// What the implementer's agent session is given (docs/factory-design.md §7):
// the prompt, the model, the CLI's flags and what the sandbox keeps read-only.
import { join } from "node:path";
import { OUT_DIR, RUN_DIR } from "../run-dirs.ts";
import { integrationBranch } from "./pick.ts";

export interface ImplementerTarget {
  readonly ticket: number;
  /** The open PR the run continues, if any. */
  readonly pr: number | undefined;
  /** The Building spec a sub-ticket belongs to; undefined for a plain ticket. */
  readonly spec: number | undefined;
  /** The ticket is a spec whose sub-tickets are all closed, finished as one PR. */
  readonly finishing?: boolean;
}

export interface ImplementerSession {
  readonly prompt: string;
  readonly model: string;
  readonly cliArgs: readonly string[];
  readonly readOnlyPaths: readonly string[];
}

// The file tools, skills and sub-agents, and all of Bash, since the
// `## Checks` commands are the target repo's own. Anything not listed is
// denied (`dontAsk`). The sandbox, not this list, is what keeps the agent
// from pushing or posting: it holds no GitHub token.
const ALLOWED_TOOLS = [
  "Read", "Glob", "Grep", "Edit", "MultiEdit", "Write", "Bash", "Skill", "Agent", "Task", "TodoWrite",
];

function specLine(target: ImplementerTarget): string {
  if (target.finishing === true) {
    return `#${target.ticket}, finishing on \`${integrationBranch(target.ticket)}\` into the default branch`;
  }
  return target.spec === undefined ? "none" : `#${target.spec}, built on \`${integrationBranch(target.spec)}\``;
}

export function implementerSession(
  target: ImplementerTarget,
  dirs: { readonly repoDir: string; readonly factoryDir: string },
): ImplementerSession {
  return {
    prompt: [
      "/factory:implementer",
      `Ticket: #${target.ticket}`,
      `Spec: ${specLine(target)}`,
      `Open PR: ${target.pr === undefined ? "none" : `#${target.pr}`}`,
      `Run directory: ${RUN_DIR}/`,
      `Output directory: ${OUT_DIR}/`,
      "",
    ].join("\n"),
    model: "claude-opus-5-5",
    cliArgs: [
      "--plugin-dir", dirs.factoryDir,
      "--add-dir", dirs.factoryDir,
      "--append-system-prompt-file", join(dirs.factoryDir, "system.md"),
      "--allowedTools", ALLOWED_TOOLS.join(","),
    ],
    // Not the git dir, unlike review's: the agent commits. Sandcastle mounts
    // its config, hooks and info read-only, so nothing the agent leaves there
    // runs in the later steps that push with a minted token.
    readOnlyPaths: [dirs.factoryDir, join(dirs.repoDir, RUN_DIR)],
  };
}
