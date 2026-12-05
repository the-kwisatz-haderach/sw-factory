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

/**
 * The routes of a run the agent ended on purpose (GLOSSARY: Route). Typed as
 * the names themselves, so code comparing a route with an unregistered one
 * fails the typecheck: a JSON import types them only as strings, so they are
 * spelled here once more, and names.test.ts pins this type to names.json.
 */
export interface Routes {
  /** The work is pushed and the PR opened or continued. */
  readonly done: "done";
  /** The agent handed the ticket back with a question or give-up reason. */
  readonly needsHuman: "needs-human";
  /** A hand-back: the PR changes `CLAUDE.md`'s `## Checks` section. */
  readonly checksChanged: "checks-changed";
  /** A hand-back: a finishing run couldn't merge the default branch in. */
  readonly mergeConflict: "merge-conflict";
}

/** A route's name, as in `routes.done`. */
export type RouteName = Routes[keyof Routes];

export const routes = registry.routes as Routes;

/** A ticket-state label's key, as in `ready` or `needsHuman`. */
export type LabelKey = keyof typeof registry.labels;

/**
 * The ticket-state labels (docs/factory-design.md §5), each key's name, as in
 * `labels.ready`. Which one a run sets stays a decision in its code.
 */
export const labels = Object.fromEntries(
  Object.entries(registry.labels).map(([key, label]) => [key, label.name]),
) as Readonly<Record<LabelKey, string>>;
