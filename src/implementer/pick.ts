// The implementer's pick (docs/factory-design.md §7, step 2): what the next
// run does, decided from a snapshot of the repo's open issues. The pick step
// and the chain step in implementer.yml, and the entrypoint's dry run, all
// ask this module, so they always agree.

export const READY_LABEL = "agent:ready";
/** A spec in Building: the factory builds its sub-tickets. */
export const SPEC_LABEL = "agent:spec";
/** Every label the factory sets starts with it. */
const AGENT_PREFIX = "agent:";

export interface Snapshot {
  /** Every open issue, as GET /repos/{owner}/{repo}/issues lists them. */
  readonly issues: readonly unknown[];
  /** The repo's default branch: a plain ticket's base and PR target. */
  readonly defaultBranch: string;
}

/** What the run does. */
export type Job =
  | {
      readonly action: "build";
      readonly ticket: number;
      /** The Building spec a sub-ticket belongs to; null for a plain ticket. */
      readonly spec: number | null;
      /** The branch the ticket's branch is cut from. */
      readonly base: string;
      /** The branch its PR merges into. */
      readonly prTarget: string;
    }
  /** A Building spec with no sub-issues: the decompose task slices it (§8c). */
  | { readonly action: "decompose"; readonly spec: number }
  | { readonly action: "nothing" };

export type Pick = Job & {
  /** Open sub-tickets of a Building spec to label `agent:ready` before the job. */
  readonly ready: readonly number[];
};

/** A Building spec's integration branch: its sub-tickets' base and PR target. */
export const integrationBranch = (spec: number) => `agent/spec-${spec}`;

/** What the pick reads of an open issue. */
interface OpenIssue {
  readonly number: number;
  /** The issue's API URL, which a sub-ticket's parent link names. */
  readonly url: string;
  /** The spec's API URL, for a sub-ticket; null for a plain ticket. */
  readonly parentUrl: string | null;
  /** Its blockers still open: any close of a blocker, not planned included, resolves it. */
  readonly openBlockers: number;
  /** Its sub-issues, open or closed; always known for a Building spec. */
  readonly subIssues: number | undefined;
  readonly createdAt: string;
  readonly labels: readonly string[];
}

export function pick(snapshot: Snapshot): Pick {
  const tickets = snapshot.issues.flatMap((raw) => {
    const issue = openIssue(raw);
    return issue === undefined ? [] : [issue];
  });
  // Each Building spec, by the URL its sub-tickets name it by.
  const building = new Map(tickets.filter((t) => t.labels.includes(SPEC_LABEL)).map((t) => [t.url, t.number]));
  const specOf = (t: OpenIssue) => (t.parentUrl === null ? undefined : building.get(t.parentUrl));
  // A Building spec's sub-tickets with no factory state yet become Ready;
  // one in any `agent:` state (Needs human, Failed, In review…) is left as
  // it is. The pick counts them Ready already, so it agrees with the
  // writes the workflow makes before the job.
  const readied = tickets.filter((t) => specOf(t) !== undefined && !t.labels.some((l) => l.startsWith(AGENT_PREFIX)));
  const writes = readied.map((t) => t.number);
  const decompose = toDecompose(tickets);
  if (decompose !== undefined) return { action: "decompose", spec: decompose, ready: writes };
  const ready = tickets
    .filter((t) => t.labels.includes(READY_LABEL) || readied.includes(t))
    // A sub-ticket waits for its spec: built on its own, it would land on
    // the default branch out of order. A spec in another repo, or closed,
    // isn't in the snapshot, so is never Building here.
    // On the frontier only: a slice is never built before the slices it
    // depends on.
    .filter((t) => t.parentUrl === null || (specOf(t) !== undefined && t.openBlockers === 0))
    .sort(oldestFirst);
  const first = ready[0];
  if (first === undefined) return { action: "nothing", ready: writes };
  const spec = specOf(first) ?? null;
  const branch = spec === null ? snapshot.defaultBranch : integrationBranch(spec);
  return { action: "build", ticket: first.number, spec, base: branch, prTarget: branch, ready: writes };
}

/**
 * The oldest Building spec with no sub-issues, open or closed: it has
 * nothing to build until it is sliced. It comes ahead of the Ready queue, so
 * building starts straight after.
 */
function toDecompose(tickets: readonly OpenIssue[]): number | undefined {
  return tickets.filter((t) => t.labels.includes(SPEC_LABEL) && t.subIssues === 0).sort(oldestFirst)[0]?.number;
}

function oldestFirst(a: OpenIssue, b: OpenIssue): number {
  return a.createdAt.localeCompare(b.createdAt) || a.number - b.number;
}

/**
 * An issue from the REST list, or undefined for a pull request, which the
 * list includes. Throws on a shape the API never gives, so a changed API
 * stops the run rather than picking wrongly.
 */
function openIssue(raw: unknown): OpenIssue | undefined {
  if (!isRecord(raw)) throw new Error("An issue in the snapshot isn't an object.");
  if ("pull_request" in raw) return undefined;
  const { number, url, created_at: createdAt, labels, parent_issue_url: parentUrl = null } = raw;
  if (
    typeof number !== "number" ||
    typeof url !== "string" ||
    typeof createdAt !== "string" ||
    !Array.isArray(labels) ||
    (parentUrl !== null && typeof parentUrl !== "string")
  ) {
    throw new Error(`Issue ${String(number)} in the snapshot has no number, url, created_at or labels, or a malformed parent.`);
  }
  const dependencies = raw["issue_dependencies_summary"];
  const openBlockers = isRecord(dependencies) ? dependencies["blocked_by"] : undefined;
  if (typeof openBlockers !== "number") throw new Error(`Issue ${number} in the snapshot has no open-blocker count.`);
  const names = labels.map((l: unknown) => (isRecord(l) && typeof l["name"] === "string" ? l["name"] : String(l)));
  const summary = raw["sub_issues_summary"];
  const subIssues = isRecord(summary) && typeof summary["total"] === "number" ? summary["total"] : undefined;
  // Read for a Building spec only: a missing count must never read as none,
  // or a sliced spec would be decomposed again.
  if (subIssues === undefined && names.includes(SPEC_LABEL)) {
    throw new Error(`Spec ${number} in the snapshot has no sub-issue count.`);
  }
  return { number, url, parentUrl, openBlockers, subIssues, createdAt, labels: names };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
