import { host } from "./host.ts";
import { readFileSync, readdirSync, statSync, rmSync, lstatSync } from "node:fs";
import { join } from "node:path";
import { sessionsDir, projectsDir } from "./paths.ts";
import type { SessionRecord as Record_ } from "passe/plugin-api";

type Parsed = { size: number; mtimeMs: number; record: Record_ };
let parsedRecords = new Map<string, Parsed>();

export function records(): Record_[] {
  let names: string[];
  try {
    names = readdirSync(sessionsDir());
  } catch {
    return [];
  }

  const out: Record_[] = [];
  const seen = new Map<string, Parsed>();
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    const file = join(sessionsDir(), name);
    let size: number | undefined;
    let mtimeMs = 0;
    try {
      const stat = statSync(file);
      size = stat.size;
      mtimeMs = stat.mtimeMs;
    } catch {}

    const had = parsedRecords.get(file);
    const unchanged = had !== undefined && size !== undefined && had.size === size && had.mtimeMs === mtimeMs;
    let record: Record_;
    if (unchanged) {
      record = had.record;
      seen.set(file, had);
    } else {
      try {
        record = JSON.parse(readFileSync(file, "utf8"));
      } catch {
        continue;
      }
      if (size !== undefined) seen.set(file, { size, mtimeMs, record });
    }

    if (typeof record.pid !== "number" || typeof record.sessionId !== "string") continue;
    if (typeof record.cwd !== "string") continue;
    if ((record.kind ?? "interactive") !== "interactive") continue;
    const seenAt = Math.max(record.statusUpdatedAt ?? record.startedAt ?? 0, mtimeMs);
    out.push({ ...record, file, seenAt });
  }
  parsedRecords = seen;
  return out;
}

export function dropProjectLink(worktree: string): void {
  const link = join(projectsDir(), host.insidePath(worktree).replace(/[^A-Za-z0-9-]/g, "-"));
  try {
    if (lstatSync(link).isSymbolicLink()) rmSync(link);
  } catch {}
}

export function forget(session: { pid: number; record?: string; machine?: string }) {
  try {
    rmSync(session.machine ? session.record ?? "" : join(sessionsDir(), String(session.pid) + ".json"), { force: true });
  } catch {}
}
