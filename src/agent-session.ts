// The agent session, sandboxed (ADR 0001). The only module that knows
// Sandcastle, which is pinned exactly in package.json: an upgrade is a change
// here and nowhere else.
//
// The agent runs `claude` in print mode inside `bwrap()` on the runner, or
// `seatbelt()` for a dry run on macOS. Either way it sees one environment
// variable, the model token. Under bwrap it also sees none of the host's
// processes (its own PID namespace), so on the runner it can't reach the job's
// GitHub or OIDC credentials (§13 item 18); Seatbelt can't hide host
// processes, which a dry run on the owner's machine accepts. It writes the checkout, which is the worktree
// (`head` strategy), except the paths given read-only, and the writable paths
// given outside it.
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { claudeCode, run, type AgentProvider } from "@ai-hero/sandcastle";
import { bwrap } from "@ai-hero/sandcastle/sandboxes/bwrap";
import { seatbelt } from "@ai-hero/sandcastle/sandboxes/seatbelt";
import { toTranscript, type StreamLine } from "./transcript.ts";

export type SandboxKind = "bwrap" | "seatbelt";

export interface AgentSessionOptions {
  readonly sandbox: SandboxKind;
  /** The checkout the agent works in. */
  readonly repoDir: string;
  readonly prompt: string;
  readonly model: string;
  /** Extra `claude` flags: the plugin, the system prompt, the tool lists. */
  readonly cliArgs: readonly string[];
  /** Host paths the agent may read but not write. */
  readonly readOnlyPaths: readonly string[];
  /** Host paths outside the checkout the agent may write, if any. */
  readonly writablePaths?: readonly string[];
  /** `CLAUDE_CODE_OAUTH_TOKEN`, the only variable the sandbox gets. */
  readonly token: string;
  /** The session is aborted after this long, so the transcript still gets written. */
  readonly abortAfterMs: number;
  /** Where the transcript array is written, whatever happens. */
  readonly transcriptPath: string;
  /** Sandcastle's own progress log. */
  readonly logPath: string;
}

/**
 * Runs one agent session to its end and writes its transcript. Rejects if the
 * session failed, timed out or couldn't start; the transcript is written
 * first, so the readers still see how it ended.
 */
export async function runAgentSession(o: AgentSessionOptions): Promise<void> {
  // Sandcastle hands the sandbox every host variable a checkout's
  // `.sandcastle/.env` names. The checkout is the PR's, and the entrypoint's
  // own environment holds a GitHub token.
  if (existsSync(join(o.repoDir, ".sandcastle", ".env"))) {
    throw new Error("The checkout has a .sandcastle/.env, which would pass host variables into the sandbox.");
  }

  const env = { CLAUDE_CODE_OAUTH_TOKEN: o.token };
  const mounts = [
    ...o.readOnlyPaths.map((path) => ({ hostPath: path, sandboxPath: path, readonly: true })),
    ...(o.writablePaths ?? []).map((path) => ({ hostPath: path, sandboxPath: path, readonly: false })),
  ];
  const sandbox = o.sandbox === "bwrap" ? bwrap({ env, mounts }) : seatbelt({ env, mounts });

  const lines: StreamLine[] = [];
  const abort = new AbortController();
  const timer = setTimeout(
    () => abort.abort(new Error(`The agent session ran past ${o.abortAfterMs / 60_000} min.`)),
    o.abortAfterMs,
  );
  try {
    await run({
      agent: withCliArgs(
        // dontAsk: a tool not on --allowedTools is denied, never prompted for.
        claudeCode(o.model, { permissionMode: "dontAsk", captureSessions: false }),
        o.cliArgs,
      ),
      sandbox,
      cwd: o.repoDir,
      prompt: o.prompt,
      branchStrategy: { type: "head" },
      maxIterations: 1,
      // Off, in effect: parallel sub-agents can go quiet for minutes, and the
      // abort above is the session's limit.
      idleTimeoutSeconds: o.abortAfterMs / 1000 + 60,
      signal: abort.signal,
      logging: {
        type: "file",
        path: o.logPath,
        onAgentStreamEvent: (event) => {
          if (event.type === "raw") lines.push({ text: event.line, receivedAt: event.timestamp });
        },
      },
    });
  } finally {
    clearTimeout(timer);
    await writeFile(o.transcriptPath, JSON.stringify(toTranscript(lines)));
  }
}

/** Appends flags Sandcastle's `claudeCode()` has no option for. */
function withCliArgs(agent: AgentProvider, args: readonly string[]): AgentProvider {
  return {
    ...agent,
    buildPrintCommand: (options) => {
      const command = agent.buildPrintCommand(options);
      return { ...command, command: [command.command, ...args.map(shellQuote)].join(" ") };
    },
  };
}

const shellQuote = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;
