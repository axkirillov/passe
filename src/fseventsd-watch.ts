import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { ActivityUpdate } from "./activity.ts";

const exec = promisify(execFile);

export const fseventsdCheckMs = 5 * 60 * 1000;
export const fseventsdLimitBytes = 1024 ** 3;
export const fseventsdCardId = "fseventsd-memory";

export type Run = (file: string, args: string[]) => Promise<string>;

export const runQuietly: Run = async (file, args) => {
  const { stdout } = await exec(file, args, { encoding: "utf8", timeout: 30_000 });
  return stdout;
};

const units: Record<string, number> = { B: 1, K: 1024, M: 1024 ** 2, G: 1024 ** 3, T: 1024 ** 4 };

export function bytesOfTopMem(mem: string): number | null {
  const m = /^(\d+(?:\.\d+)?)([BKMGT])[+-]?$/.exec(mem.trim());
  return m ? Math.round(Number(m[1]) * units[m[2]]) : null;
}

export async function fseventsdFootprint(run: Run = runQuietly): Promise<number | null> {
  try {
    const pid = (await run("/usr/bin/pgrep", ["-x", "fseventsd"])).trim().split("\n")[0];
    if (!/^\d+$/.test(pid)) return null;
    const out = await run("/usr/bin/top", ["-l", "1", "-pid", pid, "-stats", "pid,mem"]);
    const row = out.split("\n").map((line) => line.trim().split(/\s+/)).find(([first]) => first === pid);
    return row?.[1] ? bytesOfTopMem(row[1]) : null;
  } catch {
    return null;
  }
}

export function gigabytes(bytes: number): string {
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

export function fseventsdCard(bytes: number): ActivityUpdate {
  return {
    id: fseventsdCardId,
    state: "attention",
    title: `fseventsd uses ${gigabytes(bytes)}`,
    detail: "It makes the Mac and this window slow. Restart it in a terminal: sudo killall fseventsd — macOS starts it again at once.",
    error: "fseventsd",
  };
}

export type Watched = { posted: boolean; update?: ActivityUpdate };

export function watchFseventsd(posted: boolean, bytes: number | null, limit = fseventsdLimitBytes): Watched {
  if (bytes === null) return { posted };
  if (bytes >= limit) return posted ? { posted } : { posted: true, update: fseventsdCard(bytes) };
  return posted ? { posted: false, update: { id: fseventsdCardId, state: "attention", title: "", gone: true } } : { posted };
}
