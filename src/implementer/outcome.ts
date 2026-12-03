// Reads the implementer agent's outcome file (GLOSSARY: Outcome file): the
// agent's claim of how its session ended, not yet checked against the task
// contract. Agent output fails closed, so anything but a well-formed `done`
// with a ticket class or a `needs-human` with a comment is broken, and the
// route (route.ts) fails the run. skills/implementer/SKILL.md step 8 is the
// writer; contract.test.ts reads its examples here.
import { readFile } from "node:fs/promises";
import { join } from "node:path";

export type Outcome =
  | { readonly outcome: "done"; readonly class: string }
  | { readonly outcome: "needs-human"; readonly comment: string };

export type OutcomeReading = { readonly ok: true; readonly outcome: Outcome } | { readonly ok: false; readonly problem: string };

/**
 * Reads the outcome file's text, `undefined` when the agent wrote none.
 * `classes` are the ticket classes a `done` may record (ticketClasses).
 */
export function readOutcome(text: string | undefined, classes: readonly string[]): OutcomeReading {
  if (text === undefined) return broken("The agent wrote no outcome file.");
  let file: unknown;
  try {
    file = JSON.parse(text);
  } catch {
    file = undefined;
  }
  if (typeof file !== "object" || file === null || Array.isArray(file)) {
    return broken("The outcome file is not a JSON object.");
  }
  const fields = file as Record<string, unknown>;
  switch (fields["outcome"]) {
    case "done": {
      const cls = fields["class"];
      if (typeof cls !== "string" || !classes.includes(cls)) {
        return broken(`Outcome 'done' records no ticket class (got '${typeof cls === "string" && cls ? cls : "<none>"}').`);
      }
      return { ok: true, outcome: { outcome: "done", class: cls } };
    }
    case "needs-human": {
      const comment = fields["comment"];
      if (typeof comment !== "string" || comment.trim() === "") return broken("Outcome 'needs-human' carries no comment.");
      return { ok: true, outcome: { outcome: "needs-human", comment } };
    }
    default: {
      const outcome = fields["outcome"];
      return broken(`Unknown outcome '${typeof outcome === "string" && outcome ? outcome : "<none>"}'.`);
    }
  }
}

/** The ticket classes in scripts/implementer/ticket-classes, which run-summary reads too. */
export async function ticketClasses(factoryDir: string): Promise<string[]> {
  const file = await readFile(join(factoryDir, "scripts/implementer/ticket-classes"), "utf8");
  return file
    .split("\n")
    .filter((line) => line !== "" && !line.startsWith("#"))
    .map((line) => line.split("\t")[0] ?? "");
}

const broken = (problem: string): OutcomeReading => ({ ok: false, problem });
