// The planned-issues file is a contract between the entrypoint, which writes
// the plan as JSON, and the workflow's filing script
// (scripts/architecture-scan/file), which refuses anything but that plan.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { planIssues } from "./plan.ts";

const root = resolve(import.meta.dirname, "../..");
const skill = readFileSync(resolve(root, "skills/architecture-scan/SKILL.md"), "utf8");

test("the filing script files the entrypoint's plan as it is", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "filing-contract-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  // A gh that has both labels and logs each call.
  writeFileSync(
    join(dir, "gh"),
    `#!/usr/bin/env bash\ncase "$1 $2" in\n  "label list") echo '[{"name":"architecture-candidate"}]' ;;\n  *) echo "$*" >> "${dir}/log" ;;\nesac\n`,
  );
  chmodSync(join(dir, "gh"), 0o755);
  const example = /```json\n([\s\S]*?)```/.exec(skill)?.[1] ?? "";
  // As main.ts writes it.
  writeFileSync(join(dir, "planned-issues.json"), JSON.stringify(planIssues(example)));

  const out = execFileSync(resolve(root, "scripts/architecture-scan/file"), ["o/r", join(dir, "planned-issues.json")], {
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}` },
    encoding: "utf8",
  });

  assert.equal(out, "Filed 1 architecture candidate.\n");
  assert.match(
    readFileSync(join(dir, "log"), "utf8"),
    /^issue create -R o\/r --title Deepen the Order intake module --body-file \S+ --label architecture-candidate --label agent:needs-human$/m,
  );
});
