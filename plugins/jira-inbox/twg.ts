import { execFile } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);

export type RunTwg = (args: string[]) => Promise<string>;

export function twgBinary(): string | undefined {
  const named = process.env.PASSE_TWG;
  const paths = named ? [named] : [join(homedir(), ".local/bin/twg"), "/opt/homebrew/bin/twg", "/usr/local/bin/twg"];
  return paths.find((path) => {
    try {
      accessSync(path, constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
}

export const runTwg: RunTwg = async (args) => {
  const twg = twgBinary();
  if (!twg) throw new Error("The Atlassian CLI (twg) is not installed.");
  const { stdout } = await exec(twg, [...args, "--output", "json", "--output-summary", "none"], { encoding: "utf8", timeout: 60_000, maxBuffer: 16 * 1024 * 1024 });
  return stdout;
};
