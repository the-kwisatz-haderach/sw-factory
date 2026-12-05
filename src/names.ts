// The names registry (names.json at the repo root) for TypeScript: the one
// place the factory's names are spelled; scripts/check-conventions rejects a
// name spelled in a source. A JSON import needs no packages, so the pick's
// bare-Node wrapper (implementer/pick-main.ts) reads it too.
import registry from "../names.json" with { type: "json" };

/** The agent branch prefixes: a branch is `<prefix><n>`. */
export interface BranchPrefixes {
  /** An implementer ticket's branch, `agent/issue-<n>`. */
  readonly issue: string;
  /** A spec's integration branch, `agent/spec-<n>`. */
  readonly spec: string;
}

export const branches: BranchPrefixes = registry.branches;
