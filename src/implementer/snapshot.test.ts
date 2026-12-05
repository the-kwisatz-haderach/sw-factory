import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readSnapshot } from "./snapshot.ts";

/** Puts a fake `gh`, running `script`, first on the PATH for the test; returns its directory, as the clone to ask in. */
function fakeGh(t: { after: (fn: () => void) => void }, script: string): string {
  const dir = mkdtempSync(join(tmpdir(), "snapshot-test-"));
  writeFileSync(join(dir, "gh"), `#!/usr/bin/env bash\n${script}\n`);
  chmodSync(join(dir, "gh"), 0o755);
  const path = process.env["PATH"];
  process.env["PATH"] = `${dir}:${path}`;
  t.after(() => {
    process.env["PATH"] = path;
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

test("reads every page of open issues and PRs, and the default branch", async (t) => {
  const dir = fakeGh(
    t,
    `case "$*" in
  "api --paginate --slurp repos/o/r/issues?state=open&per_page=100") echo '[[{"number": 1}], [{"number": 2}]]' ;;
  "api --paginate --slurp repos/o/r/pulls?state=open&per_page=100") echo '[[{"number": 30}]]' ;;
  "repo view --json defaultBranchRef --jq .defaultBranchRef.name") echo trunk ;;
  *) exit 1 ;;
esac`,
  );
  assert.deepEqual(await readSnapshot(dir, "o/r"), {
    issues: [{ number: 1 }, { number: 2 }],
    openPrs: [{ number: 30 }],
    defaultBranch: "trunk",
  });
});

test("an answer that isn't pages stops the read rather than reading as nothing open", async (t) => {
  const dir = fakeGh(t, `echo '{"message": "Not Found"}'`);
  await assert.rejects(readSnapshot(dir, "o/r"), /gh api returned no pages of issues/);
});
