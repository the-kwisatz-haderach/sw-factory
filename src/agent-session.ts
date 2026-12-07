// The agent session, sandboxed (ADR 0001). The only module that knows
// Sandcastle, which is pinned exactly in package.json: an upgrade is a change
// here and nowhere else.
//
// The agent runs `claude` in print mode inside `bwrap()` on the runner, or
// `seatbelt()` for a dry run on macOS. Either way it sees one environment
// variable, the model token, plus DOCKER_HOST when the target opted in to a
// Docker daemon (ADR 0003). Under bwrap it also sees none of the host's
// processes (its own PID namespace), so on the runner it can't reach the job's
// GitHub or OIDC credentials (§13 item 18); Seatbelt can't hide host
// processes, which a dry run on the owner's machine accepts. It writes the checkout, which is the worktree
// (`head` strategy), except the paths given read-only, and the writable paths
// given outside it.
//
// Sandcastle starts `bwrap` with this process's whole environment, and
// `--clearenv` clears only the command bwrap runs: bwrap itself stays in the
// sandbox as its PID 1, and its /proc/1/environ is readable there. So the
// session never runs in the entrypoint's process, whose environment holds the
// job's GitHub token and OIDC request variables. It runs in a child of this
// module started with only SANDBOX_HOST_ENV, and gets its options, the model
// token among them, on stdin.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { claudeCode, createSandbox, run, type AgentProvider, type SandboxProvider } from "@ai-hero/sandcastle";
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
  /**
   * The socket of the rootless Docker daemon scripts/setup-docker started, if
   * the target opted in (ADR 0003): mounted into the sandbox at its own path,
   * and named by DOCKER_HOST.
   */
  readonly dockerSocket?: string;
}

/**
 * The host variables the session's process keeps, and with it bwrap's PID 1
 * in the sandbox: what Sandcastle needs to find the toolchain (`PATH`) and
 * make the sandbox's private home and temp dirs. Nothing secret.
 */
export const SANDBOX_HOST_ENV = ["PATH", "HOME", "TMPDIR", "LANG"] as const;

/** The part of `env` the session's process is started with. */
export function sandboxHostEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  return Object.fromEntries(
    SANDBOX_HOST_ENV.flatMap((name) => (env[name] === undefined ? [] : [[name, env[name]]])),
  );
}

/**
 * Runs one agent session to its end and writes its transcript. Rejects if the
 * session failed, timed out or couldn't start; the transcript is written
 * first, so the readers still see how it ended.
 */
export async function runAgentSession(o: AgentSessionOptions): Promise<void> {
  try {
    await inChild({ kind: "session", options: o });
  } finally {
    // The child writes it; this covers a child that died before it could.
    if (!existsSync(o.transcriptPath)) await writeFile(o.transcriptPath, JSON.stringify(toTranscript([])));
  }
}

/**
 * Runs one shell command in a sandbox made as an agent session's is, in a
 * fresh worktree of `repoDir`, with `env` as its only variables, and returns
 * its stdout and exit code. For live tests of what the sandbox lets the agent
 * see.
 */
export async function probeSandbox(p: {
  readonly sandbox: SandboxKind;
  readonly repoDir: string;
  readonly command: string;
  readonly env: Record<string, string>;
  readonly dockerSocket?: string;
}): Promise<{ stdout: string; exitCode: number }> {
  const dir = await mkdtemp(join(tmpdir(), "probe-"));
  try {
    const resultPath = join(dir, "result.json");
    await inChild({ kind: "probe", ...p, resultPath });
    return JSON.parse(await readFile(resultPath, "utf8")) as { stdout: string; exitCode: number };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

type ChildJob =
  | { readonly kind: "session"; readonly options: AgentSessionOptions }
  | {
      readonly kind: "probe";
      readonly sandbox: SandboxKind;
      readonly repoDir: string;
      readonly command: string;
      readonly env: Record<string, string>;
      readonly dockerSocket?: string;
      readonly resultPath: string;
    };

const THIS_FILE = fileURLToPath(import.meta.url);

/** Runs `job` in a child of this module, started with only SANDBOX_HOST_ENV. */
async function inChild(job: ChildJob): Promise<void> {
  const repoDir = job.kind === "session" ? job.options.repoDir : job.repoDir;
  // Sandcastle hands the sandbox every host variable a checkout's
  // `.sandcastle/.env` names, from the child's environment; refuse it all the
  // same. The checkout is the PR's.
  if (existsSync(join(repoDir, ".sandcastle", ".env"))) {
    throw new Error("The checkout has a .sandcastle/.env, which would pass host variables into the sandbox.");
  }
  const child = spawn(process.execPath, ["--import", import.meta.resolve("tsx"), THIS_FILE], {
    env: sandboxHostEnv(process.env),
    stdio: ["pipe", "inherit", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (chunk: Buffer) => {
    process.stderr.write(chunk);
    stderr = (stderr + chunk.toString()).slice(-4000);
  });
  child.stdin.end(JSON.stringify(job));
  const code = await new Promise<number | null>((done, fail) => {
    child.once("error", fail);
    child.once("close", done);
  });
  if (code !== 0) {
    throw new Error(`The sandboxed session failed (exit ${code}): ${stderr.trim().split("\n").at(-1) ?? ""}`);
  }
}

/** The child's side: reads the job from stdin and runs it here. */
async function childMain(): Promise<void> {
  let input = "";
  for await (const chunk of process.stdin) input += chunk;
  const job = JSON.parse(input) as ChildJob;
  try {
    if (job.kind === "session") await runHere(job.options);
    else await probeHere(job);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}

type Mount = { hostPath: string; sandboxPath: string; readonly: boolean };

/** The sandbox, with `env` as its variables plus DOCKER_HOST when it gets the Docker socket. */
function sandboxOf(kind: SandboxKind, env: Record<string, string>, mounts: Mount[], dockerSocket?: string): SandboxProvider {
  const docker = dockerSocket === undefined ? undefined : { hostPath: dockerSocket, sandboxPath: dockerSocket, readonly: false };
  const all = docker === undefined ? mounts : [...mounts, docker];
  const vars = dockerSocket === undefined ? env : { ...env, DOCKER_HOST: `unix://${dockerSocket}` };
  return kind === "bwrap" ? bwrap({ env: vars, mounts: all }) : seatbelt({ env: vars, mounts: all });
}

async function runHere(o: AgentSessionOptions): Promise<void> {
  const mounts = [
    ...o.readOnlyPaths.map((path) => ({ hostPath: path, sandboxPath: path, readonly: true })),
    ...(o.writablePaths ?? []).map((path) => ({ hostPath: path, sandboxPath: path, readonly: false })),
  ];
  const sandbox = sandboxOf(o.sandbox, { CLAUDE_CODE_OAUTH_TOKEN: o.token }, mounts, o.dockerSocket);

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

async function probeHere(p: Extract<ChildJob, { kind: "probe" }>): Promise<void> {
  const sandbox = await createSandbox({
    branch: `probe-${process.pid}-${Date.now()}`,
    cwd: p.repoDir,
    sandbox: sandboxOf(p.sandbox, p.env, [], p.dockerSocket),
  });
  try {
    const { stdout, exitCode } = await sandbox.exec(p.command);
    await writeFile(p.resultPath, JSON.stringify({ stdout, exitCode }));
  } finally {
    await sandbox.close();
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

if (process.argv[1] !== undefined && resolve(process.argv[1]) === THIS_FILE) await childMain();
