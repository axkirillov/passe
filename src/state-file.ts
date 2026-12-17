import { readFileSync, statSync, type Stats } from "node:fs";

type Kept = { dev: number; ino: number; size: number; mtimeMs: number; ctimeMs: number; text: string };

const kept = new Map<string, Kept>();
const keptFilesAtMost = 8192;
const keptBytesAtMost = 64 * 1024;
const settledAfterMs = 2000;

export function readStateText(path: string, now = Date.now()): string {
  const stat = statSync(path);
  const was = kept.get(path);
  if (was && unchanged(was, stat)) return was.text;
  const text = readFileSync(path, "utf8");
  kept.delete(path);
  if (stat.size <= keptBytesAtMost && settled(stat, now)) {
    kept.set(path, { dev: stat.dev, ino: stat.ino, size: stat.size, mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs, text });
    if (kept.size > keptFilesAtMost) kept.delete(kept.keys().next().value!);
  }
  return text;
}

function settled(stat: Stats, now: number): boolean {
  return Math.max(stat.mtimeMs, stat.ctimeMs) < now - settledAfterMs;
}

function unchanged(was: Kept, now: Stats): boolean {
  return was.dev === now.dev && was.ino === now.ino && was.size === now.size && was.mtimeMs === now.mtimeMs && was.ctimeMs === now.ctimeMs;
}
