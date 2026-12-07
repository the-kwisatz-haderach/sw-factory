import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
