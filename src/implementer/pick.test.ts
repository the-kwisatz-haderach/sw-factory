import { test } from "node:test";
import assert from "node:assert/strict";
import { pick as pickFrom } from "./pick.ts";

const REPO = "https://api.github.com/repos/o/r";

/** The pick, on a repo whose default branch is `main`, with no open PR unless the test says. */
const pick = ({ issues, openPrs = [] }: { issues: readonly unknown[]; openPrs?: readonly unknown[] }) =>
  pickFrom({ issues, openPrs, defaultBranch: "main" });
/** A plain ticket's build: from and into the default branch. */
const plain = (ticket: number, ready: number[] = []) => ({
  action: "build", ticket, spec: null, base: "main", prTarget: "main", ready,
});
/** A sub-ticket's build: from and into its spec's integration branch. */
const sub = (ticket: number, spec: number, ready: number[] = []) => ({
  action: "build", ticket, spec, base: `agent/spec-${spec}`, prTarget: `agent/spec-${spec}`, ready,
});
const nothing = (ready: number[] = []) => ({ action: "nothing", ready });
/** A spec's finish: its integration branch into the default branch, claimed from `queue`. */
const finishing = (spec: number, queue = "agent:spec", ready: number[] = []) => ({
  action: "finish", spec, base: `agent/spec-${spec}`, prTarget: "main", queue, ready,
});

/** An open PR as GET /repos/{owner}/{repo}/pulls lists it, from a branch of this repo unless `fork`. */
function openPr(number: number, head: string, { fork = false } = {}): Record<string, unknown> {
  return {
    number,
    state: "open",
    head: { ref: head, repo: { full_name: fork ? "x/fork" : "o/r" } },
    base: { ref: "main", repo: { full_name: "o/r" } },
  };
}

/**
 * An open issue as GET /repos/{owner}/{repo}/issues lists it: a plain Ready
 * ticket unless the test says otherwise.
 */
function issue(
  number: number,
  createdAt: string,
  {
    labels = ["agent:ready"],
    parent = null as number | null,
    blockedBy = 0,
    subIssues = 0,
    closedSubIssues = 0,
    pullRequest = false,
  } = {},
): Record<string, unknown> {
  return {
    number,
    url: `${REPO}/issues/${number}`,
    repository_url: REPO,
    created_at: createdAt,
    labels: labels.map((name) => ({ name })),
    parent_issue_url: parent === null ? null : `${REPO}/issues/${parent}`,
    issue_dependencies_summary: { blocked_by: blockedBy, total_blocked_by: blockedBy, blocking: 0, total_blocking: 0 },
    sub_issues_summary: {
      total: subIssues,
      completed: closedSubIssues,
      percent_completed: subIssues === 0 ? 0 : Math.floor((100 * closedSubIssues) / subIssues),
    },
    ...(pullRequest ? { pull_request: { url: `${REPO}/pulls/${number}` } } : {}),
  };
}

test("a plain Ready ticket is built from and into the default branch", () => {
  assert.deepEqual(pick({ issues: [issue(4, "2026-11-02T10:00:00Z")] }), plain(4));
  const trunk = pickFrom({ issues: [issue(4, "2026-11-02T10:00:00Z")], defaultBranch: "trunk", openPrs: [] });
  assert.deepEqual(trunk, { ...plain(4), base: "trunk", prTarget: "trunk" });
});

test("the oldest Ready ticket is built, pull requests ignored", () => {
  // Newest first, as the API lists them; #7, the oldest, is a PR.
  const issues = [
    issue(9, "2026-11-20T10:00:00Z"),
    issue(7, "2026-11-01T10:00:00Z", { pullRequest: true }),
    issue(4, "2026-11-02T10:00:00Z"),
    issue(6, "2026-11-10T10:00:00Z"),
  ];
  assert.deepEqual(pick({ issues }), plain(4));
});

test("with no Ready ticket there is nothing to do", () => {
  assert.deepEqual(pick({ issues: [] }), nothing());
  assert.deepEqual(pick({ issues: [issue(1, "2026-01-01T00:00:00Z", { pullRequest: true })] }), nothing());
  // Open, but not Ready.
  const notReady = ["agent:needs-human", "agent:failed", "agent:in-progress", "agent:explore"];
  const issues = notReady.map((label, i) => issue(i + 1, "2026-01-01T00:00:00Z", { labels: [label] }));
  assert.deepEqual(pick({ issues }), nothing());
});

test("a Ready sub-ticket whose spec isn't Building is skipped", () => {
  // #2's spec #1 is still in triage; #12's spec #11 is closed, so not in the snapshot.
  const issues = [
    issue(1, "2026-10-01T00:00:00Z", { labels: ["ready-for-agent"] }),
    issue(2, "2026-10-02T00:00:00Z", { parent: 1 }),
    issue(12, "2026-10-03T00:00:00Z", { parent: 11 }),
    issue(5, "2026-11-05T00:00:00Z"),
  ];
  assert.deepEqual(pick({ issues }), plain(5));
  assert.deepEqual(pick({ issues: issues.slice(0, 3) }), nothing());
});

test("a Ready sub-ticket of a Building spec is built from and into the spec's integration branch", () => {
  const issues = [issue(1, "2026-10-01T00:00:00Z", { labels: ["agent:spec"], subIssues: 2 }), issue(2, "2026-10-02T00:00:00Z", { parent: 1 })];
  assert.deepEqual(pick({ issues }), sub(2, 1));
});

test("a Ready sub-ticket with an open blocker is skipped", () => {
  const issues = [
    issue(1, "2026-10-01T00:00:00Z", { labels: ["agent:spec"], subIssues: 2 }),
    issue(2, "2026-10-02T00:00:00Z", { parent: 1, blockedBy: 1 }),
    issue(3, "2026-10-03T00:00:00Z", { parent: 1 }),
  ];
  assert.deepEqual(pick({ issues }), sub(3, 1));
  assert.deepEqual(pick({ issues: issues.slice(0, 2) }), nothing());
});

test("a sub-ticket whose blockers are all closed, even as not planned, is built", () => {
  // The API counts only open blockers in `blocked_by`; `total_blocked_by` keeps the closed ones.
  const unblocked = issue(2, "2026-10-02T00:00:00Z", { parent: 1 });
  unblocked["issue_dependencies_summary"] = { blocked_by: 0, total_blocked_by: 2, blocking: 0, total_blocking: 0 };
  const issues = [issue(1, "2026-10-01T00:00:00Z", { labels: ["agent:spec"], subIssues: 2 }), unblocked];
  assert.deepEqual(pick({ issues }), sub(2, 1));
});

test("a sub-ticket in Needs human or Failed is never picked", () => {
  const issues = [
    issue(1, "2026-10-01T00:00:00Z", { labels: ["agent:spec"], subIssues: 2 }),
    issue(2, "2026-10-02T00:00:00Z", { parent: 1, labels: ["agent:needs-human"] }),
    issue(3, "2026-10-03T00:00:00Z", { parent: 1, labels: ["agent:failed"] }),
  ];
  assert.deepEqual(pick({ issues }), nothing());
});

test("plain tickets and frontier sub-tickets share one queue, oldest first", () => {
  const issues = [
    issue(10, "2026-11-10T00:00:00Z"),
    issue(1, "2026-10-01T00:00:00Z", { labels: ["agent:spec"], subIssues: 2 }),
    issue(8, "2026-11-08T00:00:00Z", { parent: 1 }),
    issue(6, "2026-11-06T00:00:00Z", { parent: 1, blockedBy: 1 }),
    issue(9, "2026-11-09T00:00:00Z"),
  ];
  assert.deepEqual(pick({ issues }), sub(8, 1));
  const older = [...issues, issue(7, "2026-11-07T00:00:00Z")];
  assert.deepEqual(pick({ issues: older }), plain(7));
});

test("a Building spec's unlabelled open sub-tickets are readied, and the oldest on the frontier built", () => {
  const issues = [
    issue(1, "2026-10-01T00:00:00Z", { labels: ["agent:spec"], subIssues: 6 }),
    // Unlabelled, or labelled only outside the factory: readied.
    issue(2, "2026-10-02T00:00:00Z", { parent: 1, labels: [] }),
    issue(3, "2026-10-03T00:00:00Z", { parent: 1, labels: ["enhancement"], blockedBy: 1 }),
    // Already in a factory state: left alone.
    issue(4, "2026-10-04T00:00:00Z", { parent: 1, labels: ["agent:needs-human"] }),
    issue(5, "2026-10-05T00:00:00Z", { parent: 1, labels: ["agent:failed"] }),
    issue(6, "2026-10-06T00:00:00Z", { parent: 1, labels: ["agent:in-review"] }),
    issue(7, "2026-10-07T00:00:00Z", { parent: 1 }),
    // A spec not Building, and a plain ticket: their unlabelled issues are left alone.
    issue(10, "2026-10-01T00:00:00Z", { labels: ["ready-for-agent"] }),
    issue(11, "2026-10-01T00:00:00Z", { parent: 10, labels: [] }),
    issue(12, "2026-10-01T00:00:00Z", { labels: [] }),
    issue(13, "2026-10-08T00:00:00Z", { parent: 1, labels: [], pullRequest: true }),
  ];
  assert.deepEqual(pick({ issues }), sub(2, 1, [2, 3]));
  // With nothing buildable, the writes are still made.
  const blocked = issues.filter((i) => i["number"] !== 2 && i["number"] !== 7);
  assert.deepEqual(pick({ issues: blocked }), nothing([3]));
});

test("a snapshot the API never gives stops the pick rather than misreading it", () => {
  const { issue_dependencies_summary: _, ...noBlockerCount } = issue(2, "2026-10-02T00:00:00Z", { parent: 1 });
  assert.throws(() => pick({ issues: [noBlockerCount] }), /Issue 2 in the snapshot has no open-blocker count/);
  assert.throws(() => pick({ issues: ["4"] }), /isn't an object/);
});

test("a Ready sub-ticket whose spec is in another repo is skipped", () => {
  const elsewhere = { ...issue(2, "2026-10-02T00:00:00Z"), parent_issue_url: "https://api.github.com/repos/o/other/issues/1" };
  const issues = [issue(1, "2026-10-01T00:00:00Z", { labels: ["agent:spec"], subIssues: 2 }), elsewhere];
  assert.deepEqual(pick({ issues }), nothing());
});

test("a Building spec whose sub-tickets are all closed is finished, ahead of an older Ready ticket", () => {
  const issues = [
    issue(4, "2026-09-01T00:00:00Z"),
    issue(1, "2026-10-01T00:00:00Z", { labels: ["agent:spec"], subIssues: 3, closedSubIssues: 3 }),
  ];
  assert.deepEqual(pick({ issues }), finishing(1));
});

test("a Building spec with an open sub-ticket isn't finished", () => {
  const issues = [
    issue(4, "2026-09-01T00:00:00Z"),
    issue(1, "2026-10-01T00:00:00Z", { labels: ["agent:spec"], subIssues: 3, closedSubIssues: 2 }),
    issue(2, "2026-10-02T00:00:00Z", { parent: 1, labels: ["agent:needs-human"] }),
  ];
  assert.deepEqual(pick({ issues }), plain(4));
});

test("a Building spec whose PR is already open isn't finished again", () => {
  const issues = [
    issue(4, "2026-09-01T00:00:00Z"),
    issue(1, "2026-10-01T00:00:00Z", { labels: ["agent:spec"], subIssues: 3, closedSubIssues: 3 }),
  ];
  assert.deepEqual(pick({ issues, openPrs: [openPr(30, "agent/spec-1")] }), plain(4));
  // Only the spec's own branch in this repo counts: not another spec's, not a fork's.
  const others = [openPr(31, "agent/spec-11"), openPr(32, "agent/spec-1", { fork: true })];
  assert.deepEqual(pick({ issues, openPrs: others }), finishing(1));
});

test("the oldest of two finishable specs is finished first", () => {
  const issues = [
    issue(2, "2026-10-02T00:00:00Z", { labels: ["agent:spec"], subIssues: 1, closedSubIssues: 1 }),
    issue(1, "2026-10-01T00:00:00Z", { labels: ["agent:spec"], subIssues: 2, closedSubIssues: 2 }),
  ];
  assert.deepEqual(pick({ issues }), finishing(1));
});

test("a Ready spec whose sub-tickets are all closed, sent back by review, continues on its integration branch", () => {
  // Review's rework moves the spec from In review to Ready; its PR is still open.
  const issues = [issue(1, "2026-10-01T00:00:00Z", { subIssues: 3, closedSubIssues: 3 }), issue(4, "2026-11-01T00:00:00Z")];
  assert.deepEqual(pick({ issues, openPrs: [openPr(30, "agent/spec-1")] }), finishing(1, "agent:ready"));
  // In the Ready queue by age, not ahead of it.
  const older = [...issues, issue(3, "2026-09-01T00:00:00Z")];
  assert.deepEqual(pick({ issues: older }), plain(3));
});

test("a Ready ticket with closed sub-issues but no spec PR open is built as a plain ticket", () => {
  const issues = [issue(1, "2026-10-01T00:00:00Z", { subIssues: 2, closedSubIssues: 2 })];
  assert.deepEqual(pick({ issues }), plain(1));
  // Nor does another PR, or a fork's branch of the same name, make it a spec.
  const others = [openPr(30, "agent/issue-1"), openPr(31, "agent/spec-1", { fork: true })];
  assert.deepEqual(pick({ issues, openPrs: others }), plain(1));
});

test("a spec in review, waiting on the owner, is left alone", () => {
  const issues = [issue(1, "2026-10-01T00:00:00Z", { labels: ["agent:in-review"], subIssues: 3, closedSubIssues: 3 })];
  assert.deepEqual(pick({ issues, openPrs: [openPr(30, "agent/spec-1")] }), nothing());
});

test("an open-PR list the API never gives stops the pick", () => {
  assert.throws(() => pick({ issues: [], openPrs: [{ number: 3 }] }), /PR 3 in the snapshot has no head or base repo/);
  const closedUnknown = issue(1, "2026-10-01T00:00:00Z", { labels: ["agent:spec"], subIssues: 2 });
  closedUnknown["sub_issues_summary"] = { total: 2 };
  assert.throws(() => pick({ issues: [closedUnknown] }), /Spec 1 in the snapshot has no sub-issue count/);
});

test("a spec to finish comes ahead of a spec to decompose", () => {
  const issues = [
    issue(7, "2026-11-07T00:00:00Z", { labels: ["agent:spec"] }),
    issue(9, "2026-11-09T00:00:00Z", { labels: ["agent:spec"], subIssues: 2, closedSubIssues: 2 }),
  ];
  assert.deepEqual(pick({ issues }), finishing(9));
});

test("a Building spec with no sub-issues is decomposed, ahead of an older Ready ticket", () => {
  const issues = [issue(3, "2026-10-01T00:00:00Z"), issue(7, "2026-11-07T00:00:00Z", { labels: ["agent:spec"] })];
  assert.deepEqual(pick({ issues }), { action: "decompose", spec: 7, ready: [] });
});

test("a decompose still carries another Building spec's readying writes", () => {
  const issues = [
    issue(1, "2026-10-01T00:00:00Z", { labels: ["agent:spec"], subIssues: 1 }),
    issue(2, "2026-10-02T00:00:00Z", { parent: 1, labels: [] }),
    issue(7, "2026-11-07T00:00:00Z", { labels: ["agent:spec"] }),
  ];
  assert.deepEqual(pick({ issues }), { action: "decompose", spec: 7, ready: [2] });
});

test("the oldest Building spec with no sub-issues is decomposed first", () => {
  // Newest first, as the API lists them.
  const issues = [
    issue(9, "2026-11-09T00:00:00Z", { labels: ["agent:spec"] }),
    issue(7, "2026-11-07T00:00:00Z", { labels: ["agent:spec"] }),
  ];
  assert.deepEqual(pick({ issues }), { action: "decompose", spec: 7, ready: [] });
});

test("a Building spec whose sub-issues are all closed is never decomposed again", () => {
  // Its sub-tickets are closed, so none is in the snapshot; its summary still counts them.
  const issues = [issue(1, "2026-10-01T00:00:00Z", { labels: ["agent:spec"], subIssues: 2 })];
  assert.deepEqual(pick({ issues }), nothing());
});

test("a spec not in Building is never decomposed", () => {
  const states = ["ready-for-agent", "agent:in-progress", "agent:needs-human", "agent:failed", "agent:in-review"];
  const issues = states.map((label, i) => issue(i + 1, "2026-10-01T00:00:00Z", { labels: [label] }));
  assert.deepEqual(pick({ issues }), nothing());
});

test("a Building spec without a sub-issue count stops the pick rather than decomposing it", () => {
  const { sub_issues_summary: _, ...noCount } = issue(7, "2026-11-07T00:00:00Z", { labels: ["agent:spec"] });
  assert.throws(() => pick({ issues: [noCount] }), /Spec 7 in the snapshot has no sub-issue count/);
});
