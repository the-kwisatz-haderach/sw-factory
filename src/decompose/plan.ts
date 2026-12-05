// Filing planning for the decompose task (#83, docs/factory-design.md §8c):
// turns the agent's tickets file into the writes for a claimed Building spec
// with no sub-issues. Either the sub-tickets to file, in the file's order,
// each blocked only by earlier ones, and the spec back to Building; or the
// agent's question and the spec to Needs human. This is the one place
// decompose's routing lives. The file is the agent's, so it is untrusted
// input: it is checked whole, and any problem refuses every write, listing
// every problem, so a spec never ends up with half a graph. The writes are
// the workflow's, with GITHUB_TOKEN (scripts/decompose/file).

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { labels } from "../names.ts";

/** The tickets file, in the agent's output directory. */
export const TICKETS_FILE = "tickets.json";

/** The plan as the entrypoint writes it, in RUNNER_TEMP, for scripts/decompose/file. */
export const PLAN_FILE = "decompose-plan.json";

/** At most this many sub-tickets per spec: one spec can't eat a week of runs (§10). */
export const MAX_TICKETS = 12;

/** GitHub refuses a longer issue title. */
const MAX_TITLE = 256;

/** The tickets file's keys: exactly one of them. */
export const FILE_KEYS = ["tickets", "needsHuman"];
/** A ticket's keys, all required. */
export const TICKET_KEYS = ["title", "body", "blockedBy"];

/** The claimed spec is in progress; a plan moves it to one of these. */
export const CLAIMED_LABEL = labels.inProgress;
export const SPEC_LABEL = labels.spec;
export const NEEDS_HUMAN_LABEL = labels.needsHuman;
/** Every filed sub-ticket's label, written last, once it is fully linked. */
export const READY_LABEL = labels.ready;

export interface PlannedTicket {
  readonly title: string;
  /** The agent's body, under a `## Parent` section naming the spec. */
  readonly body: string;
  /** Its blockers, as 1-based positions of earlier tickets in `tickets`. */
  readonly blockedBy: readonly number[];
}

export type Plan =
  | {
      readonly ok: true;
      readonly spec: number;
      /** The sub-tickets to file, in order; none for a hand-back. */
      readonly tickets: readonly PlannedTicket[];
      /** Posted on the spec after the filing, before its label moves. */
      readonly comment: string;
      readonly remove: typeof CLAIMED_LABEL;
      readonly add: typeof SPEC_LABEL | typeof NEEDS_HUMAN_LABEL;
    }
  | { readonly ok: false; readonly problems: readonly string[] };

/**
 * The tickets file's text from the agent's output directory. A missing file
 * (the agent gave up, or never got to it) fails the run, saying so.
 */
export async function readTickets(outDir: string): Promise<string> {
  try {
    return await readFile(join(outDir, TICKETS_FILE), "utf8");
  } catch {
    throw new Error("The agent wrote no tickets file.");
  }
}

/** The writes for spec `spec` from the tickets file's text; or every problem that refuses the file. */
export function planFiling(text: string, spec: number): Plan {
  const problems: string[] = [];
  const parsed = parseFile(text, problems);
  if (parsed === undefined || problems.length > 0) return { ok: false, problems };
  if (typeof parsed === "string") {
    return {
      ok: true,
      spec,
      tickets: [],
      comment: [
        "## Not decomposed",
        "",
        parsed.trim(),
        "",
        "---",
        "",
        `Answer in the spec or a comment, then re-add \`${SPEC_LABEL}\` to slice it again.`,
        "",
      ].join("\n"),
      remove: CLAIMED_LABEL,
      add: NEEDS_HUMAN_LABEL,
    };
  }
  const tickets = parsed;
  return {
    ok: true,
    spec,
    tickets: tickets.map((t) => ({ ...t, body: `## Parent\n\n#${spec}\n\n${t.body.trim()}\n` })),
    comment: [
      "## Decomposed",
      "",
      `The factory sliced this spec into ${tickets.length} sub-tickets, filed as its sub-issues with their blocking edges, each \`${READY_LABEL}\`. Building starts with the first run:`,
      "",
      ...tickets.map((t, i) => `${i + 1}. ${named(t)}`),
      "",
    ].join("\n"),
    remove: CLAIMED_LABEL,
    add: SPEC_LABEL,
  };
}

/** The plan in plain text, for the dry run to print. */
export function describePlan(plan: Plan): string {
  if (!plan.ok) return ["The tickets file is refused:", ...plan.problems.map((p) => `- ${p}`), ""].join("\n");
  return [
    ...plan.tickets.map((t, i) => [`=== Ticket ${i + 1}: ${named(t)}`, "", t.body].join("\n")),
    [`=== Spec #${plan.spec}: ${plan.remove} -> ${plan.add}`, "", plan.comment].join("\n"),
  ].join("\n");
}

/** A ticket's title, and its blockers by position. */
function named(t: PlannedTicket): string {
  return t.blockedBy.length === 0 ? t.title : `${t.title} (blocked by ${t.blockedBy.join(", ")})`;
}

/** The tickets to file, or the question to hand back; undefined, with every problem, for neither. */
function parseFile(text: string, problems: string[]): PlannedTicket[] | string | undefined {
  let file: unknown;
  try {
    file = JSON.parse(text);
  } catch {
    problems.push("The tickets file isn't JSON.");
    return undefined;
  }
  if (!isObject(file) || FILE_KEYS.filter((k) => k in file).length !== 1) {
    problems.push('The tickets file must have exactly one of "tickets" or "needsHuman".');
    return undefined;
  }
  problems.push(...unknownKeys(file, FILE_KEYS, "The tickets file"));
  if ("needsHuman" in file) {
    const question = file["needsHuman"];
    if (typeof question === "string" && question.trim() !== "") return question;
    problems.push('"needsHuman" must be a non-empty string: the question for the owner.');
    return undefined;
  }
  const list = file["tickets"];
  if (!Array.isArray(list)) {
    problems.push('"tickets" must be a list of tickets.');
    return undefined;
  }
  if (list.length === 0) {
    problems.push('The tickets file lists no tickets: a spec that can\'t be sliced is handed back with "needsHuman".');
  }
  if (list.length > MAX_TICKETS) {
    problems.push(`The tickets file lists ${list.length} tickets; at most ${MAX_TICKETS} may be filed: split the spec.`);
  }
  const tickets: PlannedTicket[] = [];
  list.forEach((t: unknown, i: number) => {
    const found = parseTicket(t, i + 1);
    if (Array.isArray(found)) problems.push(...found);
    else tickets.push(found);
  });
  return problems.length > 0 ? undefined : tickets;
}

/** The ticket at 1-based `position`, or what is wrong with it. */
function parseTicket(t: unknown, position: number): PlannedTicket | string[] {
  if (!isObject(t)) return [`Ticket ${position}: not an object.`];
  const { title, body, blockedBy } = t;
  const titled = typeof title === "string" && title.trim() !== "" && !/[\r\n]/.test(title) && title.length <= MAX_TITLE;
  const where = titled ? `Ticket ${position} (${title})` : `Ticket ${position}`;
  const problems = unknownKeys(t, TICKET_KEYS, where);
  if (!titled) problems.push(`${where}: "title" must be a non-empty line of at most ${MAX_TITLE} characters.`);
  if (typeof body !== "string" || body.trim() === "") problems.push(`${where}: "body" must be a non-empty string.`);
  if (!Array.isArray(blockedBy) || !blockedBy.every((b) => Number.isInteger(b))) {
    problems.push(`${where}: "blockedBy" must be a list of ticket positions.`);
  } else {
    // An earlier ticket only: it is filed first, so its id exists to link
    // to, and the graph can't hold a cycle.
    blockedBy.forEach((b: number, i) => {
      if (blockedBy.indexOf(b) !== i) problems.push(`${where}: blocker ${b} is listed twice.`);
      else if (b < 1 || b >= position) problems.push(`${where}: blocker ${b} isn't an earlier ticket.`);
    });
  }
  return problems.length > 0 ? problems : { title: title as string, body: body as string, blockedBy: blockedBy as number[] };
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** A misspelt key (`blocked_by`) would silently drop what it holds. */
function unknownKeys(o: Record<string, unknown>, keys: readonly string[], where: string): string[] {
  return Object.keys(o)
    .filter((k) => !keys.includes(k))
    .map((k) => `${where}: unknown key "${k}".`);
}
