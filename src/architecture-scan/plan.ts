// Issue planning for the architecture scan (#49): turns the agent's
// candidates file into the architecture candidates to file. The file is the
// agent's, so it is untrusted input: it is validated whole, and anything
// unexpected is an error that fails the run, never a partly filed scan.
// Filing is the workflow's, with GITHUB_TOKEN.

import { labels } from "../names.ts";

/** The candidates file, in the agent's output directory. */
export const CANDIDATES_FILE = "candidates.json";

/** Ranked best first; only the first two are filed. */
export const STRENGTHS = ["Strong", "Worth exploring", "Speculative"] as const;

export interface PlannedIssue {
  readonly title: string;
  readonly body: string;
  readonly labels: readonly string[];
}

interface Candidate {
  readonly title: string;
  readonly files: readonly string[];
  readonly problem: string;
  readonly solution: string;
  readonly benefits: { readonly locality: string; readonly leverage: string; readonly tests: string };
  readonly diagrams: { readonly before: string; readonly after: string };
  readonly strength: (typeof STRENGTHS)[number];
  readonly adr_conflict: string | null;
  readonly open_questions: readonly string[];
}

/**
 * Marks an issue as the scan's: the gate, the prep and the filing step find
 * or make it by this name (filing-contract.test.ts pins them together).
 */
export const CANDIDATE_LABEL = "architecture-candidate";

const LABELS = [CANDIDATE_LABEL, labels.needsHuman];
/** At most this many are filed per scan, so the owner is never flooded. */
const MAX_ISSUES = 2;
/** GitHub's limit on an issue title. */
const MAX_TITLE = 256;
/** What a diagram may start with: the types GitHub renders that fit a before/after. */
const MERMAID_TYPES = ["flowchart", "graph", "sequenceDiagram", "classDiagram", "stateDiagram", "stateDiagram-v2", "erDiagram"];

/**
 * The issues to file, from the candidates file's text: `Speculative` dropped,
 * the agent's order kept, at most two. Throws if the file is malformed.
 */
export function planIssues(text: string): PlannedIssue[] {
  return parseCandidates(text)
    .filter((c) => c.strength !== "Speculative")
    .slice(0, MAX_ISSUES)
    .map((c) => ({ title: c.title, body: render(c), labels: LABELS }));
}

/** The plan in plain text, for the dry run to print. */
export function describePlan(issues: readonly PlannedIssue[]): string {
  if (issues.length === 0) return "No architecture candidate to file.\n";
  return [
    `${issues.length} architecture candidate${issues.length === 1 ? "" : "s"} to file.\n`,
    ...issues.map((issue, i) => [`=== Issue ${i + 1}: ${issue.title}`, `Labels: ${issue.labels.join(", ")}`, "", issue.body].join("\n")),
  ].join("\n");
}

function parseCandidates(text: string): Candidate[] {
  let file: unknown;
  try {
    file = JSON.parse(text);
  } catch {
    throw new Error("The candidates file isn't JSON.");
  }
  if (!isObject(file) || !Array.isArray(file["candidates"])) {
    throw new Error('candidates file: no "candidates" list.');
  }
  onlyKeys(file, ["candidates"], "candidates file");
  return file["candidates"].map((c: unknown, i: number) => parseCandidate(c, `candidate ${i + 1}`));
}

function parseCandidate(c: unknown, where: string): Candidate {
  if (!isObject(c)) throw new Error(`${where}: not an object.`);
  onlyKeys(
    c,
    ["title", "files", "problem", "solution", "benefits", "diagrams", "strength", "adr_conflict", "open_questions"],
    where,
  );
  const field = (path: string) => fieldAt(c, path);
  const text = (path: string): string => {
    const value = field(path);
    if (typeof value !== "string" || value.trim() === "") throw new Error(`${where}: "${path}" must be a non-empty string.`);
    return value;
  };
  const list = (path: string): string[] => {
    const value = field(path);
    if (!Array.isArray(value) || value.length === 0 || !value.every((v) => typeof v === "string" && v.trim() !== "")) {
      throw new Error(`${where}: "${path}" must be a non-empty list of strings.`);
    }
    return value as string[];
  };
  const diagram = (path: string): string => {
    const value = text(path);
    if (value.includes("```")) throw new Error(`${where}: "${path}" must not contain a code fence.`);
    const type = value.trimStart().split(/\s/, 1)[0] ?? "";
    if (!MERMAID_TYPES.includes(type)) {
      throw new Error(`${where}: "${path}" must start with a Mermaid diagram type (${MERMAID_TYPES.join(", ")}).`);
    }
    return value;
  };

  const title = text("title");
  if (title.includes("\n")) throw new Error(`${where}: "title" must be one line.`);
  if (title.length > MAX_TITLE) throw new Error(`${where}: "title" is over ${MAX_TITLE} characters.`);
  const strength = field("strength");
  if (!STRENGTHS.some((s) => s === strength)) throw new Error(`${where}: "strength" must be one of ${STRENGTHS.join(", ")}.`);
  const adrConflict = field("adr_conflict") ?? null;
  if (adrConflict !== null && (typeof adrConflict !== "string" || adrConflict.trim() === "")) {
    throw new Error(`${where}: "adr_conflict" must be a non-empty string or null.`);
  }

  return {
    title,
    files: list("files"),
    problem: text("problem"),
    solution: text("solution"),
    benefits: { locality: text("benefits.locality"), leverage: text("benefits.leverage"), tests: text("benefits.tests") },
    diagrams: { before: diagram("diagrams.before"), after: diagram("diagrams.after") },
    strength: strength as Candidate["strength"],
    adr_conflict: adrConflict,
    open_questions: list("open_questions"),
  };
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** A misspelt key (`adr_conflicts`) would silently drop what it holds. */
function onlyKeys(o: Record<string, unknown>, keys: readonly string[], where: string): void {
  const unknown = Object.keys(o).find((k) => !keys.includes(k));
  if (unknown !== undefined) throw new Error(`${where}: unknown key "${unknown}".`);
}

/** The value at a dotted path, or undefined. */
const fieldAt = (o: Record<string, unknown>, path: string): unknown =>
  path.split(".").reduce<unknown>((v, k) => (isObject(v) ? v[k] : undefined), o);

function render(c: Candidate): string {
  return [
    `**Strength:** ${c.strength}`,
    "",
    ...(c.adr_conflict === null ? [] : [...callout(`**ADR conflict:** ${c.adr_conflict}`), ""]),
    "## Files",
    "",
    ...c.files.map((f) => `- \`${f}\``),
    "",
    "## Problem",
    "",
    c.problem,
    "",
    "## Solution",
    "",
    c.solution,
    "",
    "## Benefits",
    "",
    `- **Locality:** ${c.benefits.locality}`,
    `- **Leverage:** ${c.benefits.leverage}`,
    `- **Tests:** ${c.benefits.tests}`,
    "",
    "## Before",
    "",
    ...mermaid(c.diagrams.before),
    "",
    "## After",
    "",
    ...mermaid(c.diagrams.after),
    "",
    "## Open questions to grill",
    "",
    ...c.open_questions.map((q) => `- ${q}`),
    "",
    "---",
    "",
    "_Filed by the factory's architecture scan. It needs a human's decisions before it can be Ready._",
    "",
  ].join("\n");
}

const mermaid = (diagram: string) => ["```mermaid", diagram, "```"];

/** A GitHub alert, so a candidate that reopens an ADR can't be missed. */
const callout = (text: string) => ["> [!WARNING]", ...text.split("\n").map((line) => `> ${line}`)];
