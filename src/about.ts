import { createHash } from "node:crypto";
import { readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, sep } from "node:path";

import { relayHome, tasksDir } from "@axkirillov/relay-contract/paths";

export function taskOf(cwd: string): string {
  for (let dir = physical(cwd); ; ) {
    try {
      statSync(join(dir, ".git"));
      return dir;
    } catch {
      const up = dirname(dir);
      if (up === dir) return cwd;
      dir = up;
    }
  }
}

export function linked(task: string): boolean {
  try {
    return !statSync(join(task, ".git")).isDirectory();
  } catch {
    return false;
  }
}

function physical(cwd: string): string {
  try {
    return realpathSync(cwd);
  } catch {
    return cwd;
  }
}

export function name(task: string): string {
  return task.split(sep).filter(Boolean).slice(-2).join("/") || task;
}

export function slug(task: string): string {
  const short = name(task)
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const hash = createHash("sha256").update(task).digest("hex").slice(0, 6);
  return `${short || "task"}-${hash}`;
}

export type Round = { id: string; at: Date };

export function rounds(task: string): Round[] {
  try {
    return readdirSync(join(tasksDir(), slug(task)))
      .filter(stamped)
      .sort()
      .map((id) => ({ id, at: opened(id) }));
  } catch {
    return [];
  }
}

export function stamped(name: string): boolean {
  return /^\d{8}-\d{6}-/.test(name);
}

export function opened(id: string): Date {
  const [y, m, d, hh, mm, ss] = [
    id.slice(0, 4),
    id.slice(4, 6),
    id.slice(6, 8),
    id.slice(9, 11),
    id.slice(11, 13),
    id.slice(13, 15),
  ].map(Number) as [number, number, number, number, number, number];
  return new Date(y, m - 1, d, hh, mm, ss);
}

export function relayedFrom(roundId: string): string | null {
  try {
    const meta = JSON.parse(readFileSync(join(relayHome(), roundId, "meta.json"), "utf8")) as { cwd?: string };
    return typeof meta.cwd === "string" && meta.cwd ? meta.cwd : null;
  } catch {
    return null;
  }
}

export function tilde(path: string): string {
  const home = homedir();
  return path === home || path.startsWith(home + sep) ? "~" + path.slice(home.length) : path;
}
