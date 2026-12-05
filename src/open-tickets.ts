// Every open ticket's number and title, which explore (so a duplicate is
// judged against the whole backlog) and decompose (so a slice doesn't redo
// one) put in the agent's prompt. Read through `gh` under whatever login the
// caller has; `gh issue list` lists only issues, never PRs.
import { exec } from "./exec.ts";

export interface OpenTicket {
  readonly number: number;
  readonly title: string;
}

/** The repo's open tickets, by number. */
export async function listOpenTickets(repoDir: string, repo: string): Promise<OpenTicket[]> {
  return (
    JSON.parse(
      await exec(repoDir, "gh", ["issue", "list", "--state", "open", "--limit", "1000", "--json", "number,title", "--repo", repo]),
    ) as OpenTicket[]
  )
    .map(({ number, title }) => ({ number, title }))
    .toSorted((a, b) => a.number - b.number);
}

/** The prompt's section listing them, one `#<n>: <title>` line each. */
export function openTicketsSection(openTickets: readonly OpenTicket[]): string[] {
  return ["=== Open tickets ===", "", ...openTickets.map((t) => `#${t.number}: ${t.title}`), ""];
}
