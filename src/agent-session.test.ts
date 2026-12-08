import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { probeSandbox, sandboxHostEnv } from "./agent-session.ts";

test("the session's process keeps only PATH, HOME, TMPDIR and LANG from the host", () => {
  assert.deepEqual(
    sandboxHostEnv({
      PATH: "/usr/bin",
      HOME: "/home/runner",
      TMPDIR: "/tmp",
      LANG: "C.UTF-8",
      GH_TOKEN: "gh",
      GITHUB_TOKEN: "gh",
      ACTIONS_ID_TOKEN_REQUEST_TOKEN: "oidc",
      ACTIONS_ID_TOKEN_REQUEST_URL: "https://oidc",
      CLAUDE_CODE_OAUTH_TOKEN: "model",
      LANGFUSE_SECRET_KEY: "lf",
    }),
    { PATH: "/usr/bin", HOME: "/home/runner", TMPDIR: "/tmp", LANG: "C.UTF-8" },
  );
});

test("a variable the host doesn't have is left out, not set empty", () => {
  assert.deepEqual(sandboxHostEnv({ PATH: "/usr/bin", GH_TOKEN: "gh" }), { PATH: "/usr/bin" });
});

// Live: bwrap is Linux-only. CI installs it (scripts/setup-bwrap), and there a
// missing bwrap fails the test rather than skipping it.
const bwrapUsable = process.platform === "linux" && spawnSync("bwrap", ["--ro-bind", "/", "/", "true"]).status === 0;
const live = bwrapUsable ? {} : process.env["CI"] === "true" && process.platform === "linux" ? {} : { skip: "needs bwrap" };

test("no process in the bwrap sandbox, bwrap's own PID 1 included, holds the host's variables", live, async () => {
  const repo = mkdtempSync(join(tmpdir(), "sandbox-env-"));
  const planted = { GH_TOKEN: "planted", ACTIONS_ID_TOKEN_REQUEST_TOKEN: "planted", ACTIONS_ID_TOKEN_REQUEST_URL: "planted" };
  Object.assign(process.env, planted);
  try {
    execFileSync("git", ["init", "-q", repo]);
    execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "t"]);
    const { stdout, exitCode } = await probeSandbox({
      sandbox: "bwrap",
      repoDir: repo,
      env: { PROBE: "1" },
      command: [
        `echo "pid1 $(tr '\\0' '\\n' < /proc/1/environ | cut -d= -f1 | sort -u | tr '\\n' ' ')"`,
        `echo "all $(cat /proc/[0-9]*/environ 2> /dev/null | tr '\\0' '\\n' | cut -d= -f1 | sort -u | tr '\\n' ' ')"`,
      ].join("; "),
    });
    assert.equal(exitCode, 0);
    const names = (label: string) => stdout.split("\n").find((l) => l.startsWith(`${label} `))?.split(" ").slice(1).filter(Boolean) ?? [];
    // PID 1 is bwrap: readable, and started with SANDBOX_HOST_ENV only.
    assert.ok(names("pid1").includes("PATH"), stdout);
    const allowed = ["HOME", "LANG", "PATH", "PROBE", "PWD", "SHLVL", "TMPDIR", "_"];
    assert.deepEqual(names("all").filter((n) => !allowed.includes(n)), []);
    assert.ok(names("all").includes("PROBE"), stdout);
  } finally {
    for (const name of Object.keys(planted)) delete process.env[name];
    rmSync(repo, { recursive: true, force: true });
  }
});

// Live, with the sandbox's Docker daemon: scripts/setup-docker sets
// SANDBOX_DOCKER_SOCKET. CI runs it, and there a missing socket fails the test.
const socket = process.env["SANDBOX_DOCKER_SOCKET"];
const dockerLive = socket || (process.env["CI"] === "true" && process.platform === "linux") ? {} : { skip: "needs scripts/setup-docker" };

test("a privileged container the agent starts can't read the runner's home or a host process's variables", dockerLive, async () => {
  assert.ok(socket, "SANDBOX_DOCKER_SOCKET is unset: run scripts/setup-docker first.");
  const home = process.env["HOME"] ?? "";
  // A host process holding a secret, as the entrypoint holds the job's tokens.
  const holder = spawn("sleep", ["300"], { env: { ...process.env, SANDBOX_PLANTED: "planted-7c1d" } });
  const repo = mkdtempSync(join(tmpdir(), "sandbox-docker-"));
  try {
    assert.ok(readFileSync(`/proc/${holder.pid}/environ`, "utf8").includes("planted-7c1d"));
    execFileSync("git", ["init", "-q", repo]);
    execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "t"]);
    const inContainer = [
      `echo "holder $(ls -d /proc/${holder.pid} 2> /dev/null | wc -l)"`,
      `cat /proc/${holder.pid}/environ > /dev/null 2>&1 && echo read-holder`,
      `grep -ls planted-7c1d /proc/[0-9]*/environ /host/proc/[0-9]*/environ 2> /dev/null | sed "s/^/leak /"`,
      `ls /host${home} > /dev/null 2>&1 && echo read-home`,
      "echo done",
    ].join("; ");
    const { stdout, exitCode } = await probeSandbox({
      sandbox: "bwrap",
      repoDir: repo,
      env: {},
      dockerSocket: socket,
      command: `docker run --rm --privileged --pid=host -v /:/host alpine:3.20 sh -c '${inContainer}'`,
    });
    assert.equal(exitCode, 0, stdout);
    const lines = stdout.trim().split("\n");
    // It sees the holder, so the reads below were real attempts.
    assert.ok(lines.includes("holder 1"), stdout);
    assert.deepEqual(lines.filter((l) => l === "read-holder" || l === "read-home" || l.startsWith("leak ")), []);
    assert.equal(lines.at(-1), "done");
  } finally {
    holder.kill();
    rmSync(repo, { recursive: true, force: true });
  }
});

// Live, and in CI only: it runs `corepack enable` on the host, adding pnpm and
// yarn shims next to its node, as the implementer's sandbox setup does (#95).
const corepackLive = process.env["CI"] === "true" ? live : { skip: "CI only: it enables corepack on the host" };

test("a target that pins pnpm in packageManager runs that pnpm from the sandbox's PATH", corepackLive, async () => {
  const repo = mkdtempSync(join(tmpdir(), "sandbox-corepack-"));
  try {
    execFileSync("git", ["init", "-q", repo]);
    writeFileSync(join(repo, "package.json"), JSON.stringify({ name: "t", packageManager: "pnpm@9.15.0" }));
    execFileSync("git", ["-C", repo, "add", "package.json"]);
    execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "t"]);
    execFileSync(fileURLToPath(new URL("../scripts/setup-corepack", import.meta.url)), [join(repo, "package.json")]);
    // No COREPACK_* variable reaches the sandbox, so the shim downloads the
    // pinned pnpm into the private home, with no TTY to answer a prompt.
    const { stdout, exitCode } = await probeSandbox({
      sandbox: "bwrap",
      repoDir: repo,
      env: {},
      command: "command -v pnpm; pnpm --version",
    });
    assert.equal(exitCode, 0, stdout);
    assert.deepEqual(stdout.trim().split("\n"), [join(dirname(process.execPath), "pnpm"), "9.15.0"]);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});
