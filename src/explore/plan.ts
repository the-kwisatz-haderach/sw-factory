// Write planning for the explore task (#69): turns the agent's findings file
// into the writes for the claimed batch, one per ticket: its "Exploration
// finding" comment and one label move out of `agent:in-progress`. This is the
// one place explore's routing lives. The file is the agent's, so it is
// untrusted input: it is checked whole, and any problem refuses every write,
// listing every problem, so one inconsistent finding can't move a ticket. The
// writes are the workflow's, with GITHUB_TOKEN. Nothing here ever closes a
// ticket.

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { labels } from "../names.ts";
import { EXPLORE_LABEL } from "./prepare.ts";

/** The findings file, in the agent's output directory. */
export const FINDINGS_FILE = "findings.json";

/**
 * The findings file's text from the agent's output directory. A missing file
 * (the agent gave up, or never got to it) fails the run, saying so.
 */
export async function readFindings(outDir: string): Promise<string> {
  try {
    return await readFile(join(outDir, FINDINGS_FILE), "utf8");
  } catch {
    throw new Error("The agent wrote no findings file.");
  }
}

export const MERITS = ["yes", "no", "unclear"] as const;

/**
 * The recommendations a finding may make. Only `ready` moves a ticket to
 * Ready; the others go to Needs human. The two closes are recommendations to
 * the owner, in the comment: the factory never closes a ticket.
 */
export const RECOMMENDATIONS = ["ready", "decide", "close-not-planned", "close-duplicate"] as const;
type Recommendation = (typeof RECOMMENDATIONS)[number];

/** The easy-call conditions, each recorded as {met, reason}, in the comment's order. */
export const CONDITIONS = {
  oneClass: "Fits exactly one ticket class",
  nameableChange: "Names its change and acceptance check without guessing",
  noAdrDecision: "Needs no ADR-worthy decision and contradicts no ADR",
  noUnaskedChanges: "Touches no checks, workflows or public interface it doesn't ask for",
  noBusinessRule: "Changes no business rule",
  noOpenQuestions: "Leaves no question for the owner",
} as const;
type Condition = keyof typeof CONDITIONS;
const CONDITION_KEYS = Object.keys(CONDITIONS) as Condition[];

/** Every claimed ticket is in progress; a write moves it to one of these. */
export const CLAIMED_LABEL = labels.inProgress;
export const READY_LABEL = labels.ready;
export const NEEDS_HUMAN_LABEL = labels.needsHuman;

export interface PlannedWrite {
  readonly ticket: number;
  readonly comment: string;
  readonly remove: typeof CLAIMED_LABEL;
  readonly add: typeof READY_LABEL | typeof NEEDS_HUMAN_LABEL;
}

/**
 * An architecture candidate labelled `agent:explore` is never explored: the
 * run hands it straight back, at the claim.
 */
export interface HandBack {
  readonly ticket: number;
  readonly comment: string;
  readonly remove: typeof EXPLORE_LABEL;
  readonly add: typeof NEEDS_HUMAN_LABEL;
}

/** The writes that hand the split-out architecture candidates back to Needs human. */
export function handBacks(candidates: readonly number[]): HandBack[] {
  return candidates.map((ticket) => ({
    ticket,
    comment: [
      "## Not explored: an architecture candidate",
      "",
      `Explore doesn't judge architecture candidates: they have their own path. Grill this one locally with \`/factory:grill-candidate ${ticket}\`, which records the decisions and offers to move it to Ready.`,
      "",
    ].join("\n"),
    remove: EXPLORE_LABEL,
    add: NEEDS_HUMAN_LABEL,
  }));
}

export type Plan ={ readonly ok: true; readonly writes: PlannedWrite[] } | { readonly ok: false; readonly problems: string[] };

interface Question {
  readonly question: string;
  readonly recommendedAnswer: string;
}

interface Finding {
  readonly ticket: number;
  readonly merit: (typeof MERITS)[number];
  readonly ticketClass: string | null;
  readonly conditions: Record<Condition, { readonly met: boolean; readonly reason: string }>;
  readonly duplicateOf: number | null;
  readonly touches: readonly string[];
  readonly proposedChange: string;
  readonly acceptanceCheck: string;
  readonly questions: readonly Question[];
  readonly recommendation: Recommendation;
}

/**
 * Each recommendation's rules, in one place: why a finding may not make it
 * (none when it may), the comment's headline, and where the ticket goes.
 * Anything but an easy call goes to Needs human with at least one question,
 * each with a recommended answer (#67): a close states its reason that way.
 */
const RULES: Record<
  Recommendation,
  { readonly refusals: (f: Finding) => string[]; readonly headline: (f: Finding) => string; readonly add: PlannedWrite["add"] }
> = {
  ready: {
    refusals: (f) => {
      const why: string[] = [];
      if (f.merit !== "yes") why.push(`merit is "${f.merit}"`);
      if (f.ticketClass === null) why.push("it has no ticket class");
      const unmet = CONDITION_KEYS.filter((c) => !f.conditions[c].met);
      if (unmet.length > 0) why.push(`${unmet.join(", ")} ${unmet.length === 1 ? "is" : "are"} not met`);
      if (f.questions.length > 0) why.push("it has open questions");
      if (f.duplicateOf !== null) why.push(`it may duplicate #${f.duplicateOf}`);
      return why.length === 0 ? [] : [`"ready" is refused: ${why.join("; ")}.`];
    },
    headline: () => "**Recommendation:** Ready. This is an easy call: every condition below is met.",
    add: READY_LABEL,
  },
  decide: {
    refusals: (f) => needsQuestion(f),
    headline: () =>
      `**Recommendation:** Needs human. This isn't an easy call: answer the questions below, then add \`${READY_LABEL}\`, or re-add \`${EXPLORE_LABEL}\` to explore it again with your answers.`,
    add: NEEDS_HUMAN_LABEL,
  },
  "close-not-planned": {
    refusals: (f) => [...(f.merit === "yes" ? [`"close-not-planned" is refused: merit is "yes".`] : []), ...needsQuestion(f)],
    headline: () =>
      `**Recommendation:** Close as not planned: the reason is under Proposed change. The factory never closes a ticket: close it yourself if you agree, or say why it has merit and re-add \`${EXPLORE_LABEL}\`.`,
    add: NEEDS_HUMAN_LABEL,
  },
  "close-duplicate": {
    refusals: (f) => [
      ...(f.duplicateOf === null ? [`"close-duplicate" needs duplicateOf: the open ticket it duplicates.`] : []),
      ...needsQuestion(f),
    ],
    headline: (f) =>
      `**Recommendation:** Close as a duplicate of #${f.duplicateOf}. The factory never closes a ticket: close it yourself if you agree, or say how it differs and re-add \`${EXPLORE_LABEL}\`.`,
    add: NEEDS_HUMAN_LABEL,
  },
};

function needsQuestion(f: Finding): string[] {
  return f.questions.length === 0 ? [`"${f.recommendation}" needs at least one question with a recommended answer.`] : [];
}

export const FINDING_KEYS = [
  "ticket", "merit", "ticketClass", "conditions", "duplicateOf", "touches",
  "proposedChange", "acceptanceCheck", "questions", "recommendation",
];

/**
 * The writes for the claimed batch, in its order, from the findings file's
 * text; or every problem that refuses the file. `classes` are the
 * implementer's ticket classes; `open` is every open ticket's number, the
 * only ones a finding may name as what it duplicates.
 */
export function planWrites(
  text: string,
  batch: readonly number[],
  classes: readonly string[],
  open: readonly number[],
): Plan {
  const problems: string[] = [];
  const findings = parseFindings(text, classes, problems);
  if (findings === undefined) return { ok: false, problems };

  for (const ticket of batch) {
    const count = findings.filter((f) => f.ticket === ticket).length;
    if (count === 0) problems.push(`#${ticket} is in the batch but has no finding.`);
    if (count > 1) problems.push(`#${ticket} has ${count} findings; it must have exactly one.`);
  }
  for (const f of findings) {
    if (!batch.includes(f.ticket)) problems.push(`#${f.ticket} has a finding but isn't in the batch.`);
    problems.push(...duplicateProblems(f, open), ...RULES[f.recommendation].refusals(f).map((p) => `#${f.ticket}: ${p}`));
  }
  if (problems.length > 0) return { ok: false, problems };

  return {
    ok: true,
    writes: batch.map((ticket) => {
      const f = findings.find((x) => x.ticket === ticket)!;
      return {
        ticket,
        comment: render(f),
        remove: CLAIMED_LABEL,
        add: RULES[f.recommendation].add,
      };
    }),
  };
}

/** The plan in plain text, for the dry run to print. */
export function describePlan(plan: Plan): string {
  if (!plan.ok) return ["The findings file is refused:", ...plan.problems.map((p) => `- ${p}`), ""].join("\n");
  return plan.writes
    .map((w) => [`=== #${w.ticket}: ${w.remove} -> ${w.add}`, "", w.comment].join("\n"))
    .join("\n");
}

/**
 * A finding may name as its duplicate only another open ticket, so the owner
 * is never told to close a ticket in favour of one that is gone.
 */
function duplicateProblems(f: Finding, open: readonly number[]): string[] {
  if (f.duplicateOf === null) return [];
  if (f.duplicateOf === f.ticket) return [`#${f.ticket}: duplicateOf names the ticket itself.`];
  return open.includes(f.duplicateOf) ? [] : [`#${f.ticket}: duplicateOf #${f.duplicateOf} isn't an open ticket.`];
}

function parseFindings(text: string, classes: readonly string[], problems: string[]): Finding[] | undefined {
  let file: unknown;
  try {
    file = JSON.parse(text);
  } catch {
    problems.push("The findings file isn't JSON.");
    return undefined;
  }
  if (!isObject(file) || !Array.isArray(file["findings"])) {
    problems.push('The findings file has no "findings" list.');
    return undefined;
  }
  problems.push(...unknownKeys(file, ["findings"], "The findings file"));
  const findings: Finding[] = [];
  file["findings"].forEach((f: unknown, i: number) => {
    const found = parseFinding(f, `Finding ${i + 1}`, classes);
    if (Array.isArray(found)) problems.push(...found);
    else findings.push(found);
  });
  return problems.length > 0 ? undefined : findings;
}

/** A finding, or what is wrong with it. */
function parseFinding(f: unknown, where: string, classes: readonly string[]): Finding | string[] {
  if (!isObject(f)) return [`${where}: not an object.`];
  if (Number.isInteger(f["ticket"]) && (f["ticket"] as number) > 0) where = `${where} (#${f["ticket"] as number})`;
  const problems = unknownKeys(f, FINDING_KEYS, where);
  const bad = (field: string, want: string) => problems.push(`${where}: "${field}" must be ${want}.`);
  const isText = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";
  const isTicket = (v: unknown): v is number => Number.isInteger(v) && (v as number) > 0;

  if (!isTicket(f["ticket"])) bad("ticket", "a ticket number");
  if (!MERITS.some((m) => m === f["merit"])) bad("merit", MERITS.join(", ").replace(/, (?=[^,]*$)/, " or "));
  if (f["ticketClass"] !== null && !classes.includes(f["ticketClass"] as string)) {
    bad("ticketClass", `null or one of ${classes.join(", ")}`);
  }
  const conditions = f["conditions"];
  if (!isObject(conditions)) {
    bad("conditions", `an object of ${CONDITION_KEYS.join(", ")}`);
  } else {
    problems.push(...unknownKeys(conditions, CONDITION_KEYS, `${where}: "conditions"`));
    for (const c of CONDITION_KEYS) {
      const v = conditions[c];
      if (!isObject(v) || typeof v["met"] !== "boolean" || !isText(v["reason"]) || Object.keys(v).length !== 2) {
        bad(`conditions.${c}`, "{met: true or false, reason: a non-empty string}");
      }
    }
  }
  if (f["duplicateOf"] !== null && !isTicket(f["duplicateOf"])) bad("duplicateOf", "null or a ticket number");
  const touches = f["touches"];
  if (!Array.isArray(touches) || !touches.every(isText)) bad("touches", "a list of non-empty strings");
  for (const field of ["proposedChange", "acceptanceCheck"]) {
    if (!isText(f[field])) bad(field, "a non-empty string");
  }
  const questions = f["questions"];
  if (
    !Array.isArray(questions) ||
    !questions.every(
      (q) => isObject(q) && isText(q["question"]) && isText(q["recommendedAnswer"]) && Object.keys(q).length === 2,
    )
  ) {
    bad("questions", "a list of {question, recommendedAnswer}, both non-empty strings");
  }
  if (!RECOMMENDATIONS.some((r) => r === f["recommendation"])) {
    bad("recommendation", RECOMMENDATIONS.join(", ").replace(/, (?=[^,]*$)/, " or "));
  }

  return problems.length > 0 ? problems : (f as unknown as Finding);
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** A misspelt key (`duplicate_of`) would silently drop what it holds. */
function unknownKeys(o: Record<string, unknown>, keys: readonly string[], where: string): string[] {
  return Object.keys(o)
    .filter((k) => !keys.includes(k))
    .map((k) => `${where}: unknown key "${k}".`);
}

function render(f: Finding): string {
  return [
    "## Exploration finding",
    "",
    // Where the ticket went, and what the owner does next.
    RULES[f.recommendation].headline(f),
    "",
    `- **Merit:** ${f.merit}`,
    `- **Ticket class:** ${f.ticketClass === null ? "none" : `\`${f.ticketClass}\``}`,
    `- **Touches:** ${f.touches.length === 0 ? "nothing named" : f.touches.map((t) => `\`${t}\``).join(", ")}`,
    ...(f.duplicateOf === null ? [] : [`- **Possible duplicate of:** #${f.duplicateOf}`]),
    "",
    "### Proposed change",
    "",
    f.proposedChange,
    "",
    "### Acceptance check",
    "",
    f.acceptanceCheck,
    "",
    "### Easy call",
    "",
    ...CONDITION_KEYS.map((c) => `- [${f.conditions[c].met ? "x" : " "}] **${CONDITIONS[c]}:** ${f.conditions[c].reason}`),
    "",
    ...(f.questions.length === 0
      ? []
      : [
          "### Questions",
          "",
          ...f.questions.flatMap((q, i) => [`${i + 1}. ${q.question}`, `   **Recommended:** ${q.recommendedAnswer}`]),
          "",
        ]),
    "---",
    "",
    "_Posted by the factory's explore run, which read the code and ran nothing: nothing here was reproduced._",
    "",
  ].join("\n");
}
