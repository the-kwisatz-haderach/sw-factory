// Runs a command in a directory, optionally feeding it stdin, and returns its
// stdout. Rejects on a non-zero exit.
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export async function exec(cwd: string, file: string, args: readonly string[], input?: string): Promise<string> {
  const child = execFileAsync(file, args, { cwd, maxBuffer: 256 * 1024 * 1024 });
  if (input !== undefined) child.child.stdin?.end(input);
  return (await child).stdout;
}
