// The two directories every task's agent session shares with the steps around
// it. Both are git-ignored for the checkout only, so nothing in them is ever
// committed. Each task's skill and workflow name them too (its contract test).

/** The prepared inputs, written by the entrypoint; read-only to the agent. */
export const RUN_DIR = ".factory-run";
/** The files the agent hands on: its outcome file, and what the task adds. */
export const OUT_DIR = ".factory-out";
