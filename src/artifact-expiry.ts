import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";

import type { Dispose } from "./archive-expiry.ts";
import { idOf } from "./log.ts";
import { allWithoutNotes as stopRecords } from "./parked.ts";
import { artifactsDir, tasksHome } from "./paths.ts";
import { allRecords } from "./session-record.ts";
import { memberships } from "./task-history.ts";

export const largeArtifactBytes = 10 * 1024 * 1024;
const dayMs = 24 * 60 * 60 * 1000;

export type ExpiredArtifacts = { gone: string[]; failed: string[] };

function unfinishedTasks(): Set<string> {
  const records = allRecords().filter(record => record.state !== "ended" && record.state !== "archived").map(record => record.task);
  const stops = stopRecords().map(stop => stop.log && idOf(stop.log));
  return new Set([...records, ...stops].filter((id): id is string => !!id));
}

function idleSince(id: string, cutoff: number): boolean {
  const { sessions, warnings } = memberships(id);
  return !warnings.length && sessions.every(session => (session.endedAt ?? session.recordedAt) < cutoff);
}

async function measure(path: string): Promise<{ bytes: number; newest: number }> {
  const own = await lstat(path);
  const total = { bytes: own.isFile() ? own.size : 0, newest: own.mtimeMs };
  if (!own.isDirectory()) return total;
  for (const name of await readdir(path)) {
    const inside = await measure(join(path, name));
    total.bytes += inside.bytes;
    total.newest = Math.max(total.newest, inside.newest);
  }
  return total;
}

export async function expireArtifacts(days: number, dispose: Dispose, now = Date.now()): Promise<ExpiredArtifacts> {
  const swept: ExpiredArtifacts = { gone: [], failed: [] };
  if (!days) return swept;
  const cutoff = now - days * dayMs;
  for (const id of await readdir(tasksHome()).catch(() => [])) {
    const folder = artifactsDir(id);
    const names = await readdir(folder).catch(() => []);
    if (!names.length || !idleSince(id, cutoff)) continue;
    let finished: boolean | undefined;
    for (const name of names) {
      const path = join(folder, name);
      try {
        const { bytes, newest } = await measure(path);
        if (bytes < largeArtifactBytes || newest >= cutoff) continue;
        finished ??= !unfinishedTasks().has(id);
        if (!finished || !idleSince(id, cutoff)) break;
        await dispose(path);
        swept.gone.push(`${id}/${name}`);
      } catch (error) { swept.failed.push(`${id}/${name}: ${error instanceof Error ? error.message : String(error)}`); }
    }
  }
  return swept;
}
