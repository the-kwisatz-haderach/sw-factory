import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { prepareExploreContext, readBatch } from "./prepare.ts";

const FACTORY_DIR = resolve(import.meta.dirname, "../..");
let tmp: string;
let repo: string;
const pathBefore = process.env["PATH"];

const git = (dir: string, ...args: string[]) =>
  execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { encoding: "utf8" }).trim();

const listed = (n: number, createdAt: string) => ({ number: n, createdAt });

before(() => {
  tmp = realpathSync(mkdtempSync(join(tmpdir(), "explore-prepare-test-")));
  repo = join(tmp, "repo");
  mkdirSync(repo);
  git(repo, "init", "-q", "-b", "main");
  writeFileSync(join(repo, "app.sh"), "one\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "one");

  // A stub gh: o/r has seven Exploring tickets, listed newest first as gh
  // does, two created the same minute; few/r has two; none/r has none.
  // Ticket 4's thread holds an earlier finding and the owner's answer.
  const seven = [
    listed(31, "2026-11-07T10:00:00Z"),
    listed(12, "2026-11-06T10:00:00Z"),
    listed(30, "2026-11-05T10:00:00Z"),
    listed(9, "2026-11-04T10:00:00Z"),
    listed(4, "2026-11-03T10:00:00Z"),
    listed(6, "2026-11-01T10:00:00Z"),
    listed(5, "2026-11-01T10:00:00Z"),
  ];
  const four = {
    number: 4,
    title: "Totals are off by a cent",
    body: "Three 0.335 lines total 1.00.",
    comments: [
      {
        author: { login: "github-actions" },
        createdAt: "2026-11-03T11:00:00Z",
        body: "## Exploration finding\n\n**Recommendation:** Needs human.",
      },
      { author: { login: "owner" }, createdAt: "2026-11-03T12:00:00Z", body: "Round in the cart's currency." },
    ],
  };
  const other = (n: number) => ({ number: n, title: `Ticket ${n}`, body: `Body ${n}.`, comments: [] });
  const fixtures = join(tmp, "gh");
  mkdirSync(fixtures);
  const fixture = (name: string, value: unknown) => writeFileSync(join(fixtures, name), JSON.stringify(value));
  fixture("o.json", seven);
  fixture("few.json", [listed(8, "2026-11-02T00:00:00Z"), listed(2, "2026-11-01T00:00:00Z")]);
  fixture("none.json", []);
  fixture("4.json", four);
  fixture("9.json", other(9));
  const bin = join(tmp, "bin");
  mkdirSync(bin);
  writeFileSync(
    join(bin, "gh"),
    `#!/usr/bin/env bash
list="issue list --label agent:explore --state open --limit 1000 --json number,createdAt"
view="--json number,title,body,comments"
case "$*" in
  "$list --repo o/r") cat "${fixtures}/o.json" ;;
  "$list --repo few/r") cat "${fixtures}/few.json" ;;
  "$list --repo none/r") cat "${fixtures}/none.json" ;;
  "issue view 4 --repo o/r $view") cat "${fixtures}/4.json" ;;
  "issue view 9 --repo o/r $view") cat "${fixtures}/9.json" ;;
  *) echo "unexpected gh $*" >&2; exit 1 ;;
esac
`,
  );
  chmodSync(join(bin, "gh"), 0o755);
  process.env["PATH"] = `${bin}:${pathBefore}`;
});

after(() => {
  process.env["PATH"] = pathBefore;
  rmSync(tmp, { recursive: true, force: true });
});

test("the batch is the oldest Exploring tickets first, at most 5", async () => {
  assert.deepEqual(await readBatch(repo, "o/r"), [5, 6, 4, 9, 30]);
});

test("fewer than 5 Exploring tickets are all batched, oldest first", async () => {
  assert.deepEqual(await readBatch(repo, "few/r"), [2, 8]);
});

test("no Exploring ticket: an empty batch", async () => {
  assert.deepEqual(await readBatch(repo, "none/r"), []);
});

test("each batched ticket's whole thread is read, earlier findings and answers included, in the batch's order", async () => {
  const outDir = join(tmp, "out");
  const context = await prepareExploreContext({ repoDir: repo, outDir, repo: "o/r", factoryDir: FACTORY_DIR, batch: [4, 9] });

  assert.equal(context.headSha, git(repo, "rev-parse", "HEAD"));
  assert.deepEqual(context.threads, [
    [
      "# #4: Totals are off by a cent",
      "",
      "Three 0.335 lines total 1.00.",
      "",
      "---",
      "",
      "**github-actions** commented on 2026-11-03T11:00:00Z:",
      "",
      "## Exploration finding",
      "",
      "**Recommendation:** Needs human.",
      "",
      "---",
      "",
      "**owner** commented on 2026-11-03T12:00:00Z:",
      "",
      "Round in the cart's currency.",
      "",
      "",
    ].join("\n"),
    ["# #9: Ticket 9", "", "Body 9.", "", ""].join("\n"),
  ]);
});

test("a stale findings file from an earlier run is cleared", async () => {
  const outDir = join(tmp, "out-rerun");
  mkdirSync(outDir);
  writeFileSync(join(outDir, "findings.json"), '{"findings":[]}');

  await prepareExploreContext({ repoDir: repo, outDir, repo: "o/r", factoryDir: FACTORY_DIR, batch: [9] });

  assert.equal(existsSync(join(outDir, "findings.json")), false);
  assert.deepEqual(readdirSync(outDir), []);
});
