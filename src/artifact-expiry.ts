import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";

import type { Dispose } from "./archive-expiry.ts";
import { idOf } from "./log.ts";
import { read as readPark } from "./parked.ts";
import { artifactsDir, parkedDir, taskDir, tasksHome } from "./paths.ts";
import { isRecordId, readRecord, recordsHome } from "./session-record.ts";
import { memberships } from "./task-history.ts";

export const largeArtifactBytes = 10 * 1024 * 1024;
const dayMs = 24 * 60 * 60 * 1000;

export type ExpiredArtifacts = { gone: string[]; failed: string[] };

async function inventory(path: string): Promise<string[]> {
  try { return await readdir(path); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

async function unfinished(id: string, ended: Set<string>): Promise<boolean> {
  const [sessions, parks] = await Promise.all([inventory(recordsHome()), inventory(parkedDir())]);
  for (const name of sessions) {
    if (!isRecordId(name) || ended.has(name)) continue;
    const record = readRecord(name);
    if (!record?.run || record.id !== name || !record.state) throw new Error(`Cannot verify session ${name}.`);
    if (record.state === "ended") ended.add(name);
    if (record.task === id && record.state !== "ended" && record.state !== "archived") return true;
  }
  for (const name of parks) {
    if (!name.endsWith(".json")) continue;
    const key = name.slice(0, -5);
    const stop = readPark(key);
    if (!stop || stop.key !== key) throw new Error(`Cannot verify parking record ${name}.`);
    if (stop.log && idOf(stop.log) === id) return true;
  }
  return false;
}

function idleSince(id: string, cutoff: number): boolean {
  const { sessions, warnings } = memberships(id);
  return !warnings.length && sessions.length > 0 && sessions.every(session => session.endedAt !== undefined && session.endedAt < cutoff);
}

async function directoryIdentity(path: string): Promise<string | undefined> {
  try {
    const info = await lstat(path, { bigint: true });
    return info.isDirectory() ? `${info.dev}:${info.ino}` : undefined;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

async function roots(id: string): Promise<string | undefined> {
  const task = await directoryIdentity(taskDir(id));
  if (!task) return undefined;
  const folder = await directoryIdentity(artifactsDir(id));
  return folder && `${task}/${folder}`;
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
  const ended = new Set<string>();
  const cutoff = now - days * dayMs;
  const home = await directoryIdentity(tasksHome());
  if (!home) return swept;
  for (const id of await inventory(tasksHome())) {
    try {
      const root = await roots(id);
      if (!root || !idleSince(id, cutoff)) continue;
      const folder = artifactsDir(id);
      let finished: boolean | undefined;
      for (const name of await readdir(folder)) {
        const path = join(folder, name);
        try {
          const { bytes, newest } = await measure(path);
          if (bytes < largeArtifactBytes || newest >= cutoff) continue;
          finished ??= !(await unfinished(id, ended));
          if (!finished) break;
          if (await directoryIdentity(tasksHome()) !== home || await roots(id) !== root || !idleSince(id, cutoff)) break;
          await dispose(path);
          swept.gone.push(`${id}/${name}`);
        } catch (error) {
          swept.failed.push(`${id}/${name}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    } catch (error) {
      swept.failed.push(`${id}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return swept;
}
