// The registry's contents, worked out by hand. Each expected value is typed by
// src/names.ts's declaration of its family, so a family that drifts from
// names.json fails here: a key added or dropped on either side, or a name
// changed in one and not the other.
import { test } from "node:test";
import assert from "node:assert/strict";
import { branches, labels, routes, type BranchPrefixes, type LabelKey, type RouteName, type Routes } from "./names.ts";

test("the branch prefixes: an implementer ticket's, and a spec's integration branch", () => {
  const expected: BranchPrefixes = { issue: "agent/issue-", spec: "agent/spec-" };
  assert.deepEqual(branches, expected);
});

test("the routes of a run the agent ended on purpose", () => {
  const expected: Routes = {
    done: "done",
    needsHuman: "needs-human",
    checksChanged: "checks-changed",
    mergeConflict: "merge-conflict",
  };
  assert.deepEqual(routes, expected);
});

test("the ticket-state labels", () => {
  const expected: Readonly<Record<LabelKey, string>> = {
    ready: "agent:ready",
    inProgress: "agent:in-progress",
    inReview: "agent:in-review",
    needsHuman: "agent:needs-human",
    failed: "agent:failed",
    explore: "agent:explore",
    spec: "agent:spec",
  };
  assert.deepEqual(labels, expected);
});

test("a route's name is one of the registry's, not any string", () => {
  // @ts-expect-error: `finished` is not a registered route.
  const unregistered: RouteName = "finished";
  assert.equal(unregistered, "finished");
});
