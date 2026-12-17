import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { slug } from "./about.ts";
import { tornDir } from "./paths.ts";

export type End = { at: number; worktree: string };

function file(task: string): string {
  return join(tornDir(), slug(task));
}

export function stamp(task: string, at: number): void {
  try {
    mkdirSync(tornDir(), { recursive: true });
    writeFileSync(
      file(task),
      JSON.stringify({ at: new Date(at).toISOString(), worktree: task }, null, 2) + "\n",
    );
  } catch {}
}

export function torn(task: string): End | null {
  let read: { at?: unknown; worktree?: unknown };
  try {
    read = JSON.parse(readFileSync(file(task), "utf8")) as { at?: unknown; worktree?: unknown };
  } catch {
    return null;
  }
  const at = typeof read.at === "string" ? Date.parse(read.at) : NaN;
  if (!Number.isFinite(at)) return null;
  return { at, worktree: typeof read.worktree === "string" && read.worktree ? read.worktree : task };
}
