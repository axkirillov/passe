import { accessSync, constants } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { gitArgv, macLines, onMachine } from "./machine.ts";

const exec = promisify(execFile);

export type Ran = { ok: boolean; out: string; err: string };

export async function run(bin: string, args: string[], env?: NodeJS.ProcessEnv): Promise<Ran> {
  try {
    const { stdout, stderr } = await exec(bin, args, {
      timeout: 60_000,
      encoding: "utf8",
      maxBuffer: 16 << 20,
      ...(env ? { env: { ...process.env, ...env } } : {}),
    });
    return { ok: true, out: stdout, err: stderr };
  } catch (e) {
    const err = e as { stdout?: string; stderr?: string; message?: string };
    return { ok: false, out: err.stdout ?? "", err: err.stderr || err.message || "" };
  }
}

export async function runGit(git: string, dir: string, args: string[], env?: Record<string, string>): Promise<Ran> {
  const [bin, argv] = gitArgv(dir, args, git, env);
  const ran = await run(bin, argv, onMachine(dir) ? undefined : env);
  return { ...ran, out: macLines(dir, ran.out) };
}

export function firstLine(text: string): string {
  return text.split("\n").map((l) => l.trim()).filter(Boolean)[0] ?? "";
}

export function binary(): string | undefined {
  return ["/opt/homebrew/bin/git", "/usr/local/bin/git", "/usr/bin/git"].find((path) => {
    try {
      accessSync(path, constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
}
