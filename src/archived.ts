import { legacyAgent } from "./harness-plugins.ts";
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { Agent } from "./agent.ts";
import type { Applied } from "./archive-git.ts";
import { atomic } from "./atomic.ts";
import { archivedDir } from "./paths.ts";
import { readStateText } from "./state-file.ts";

export type Archived = {
  key: string;
  cwd: string;
  agent: Agent;
  worktree: string;
  repo?: string;
  main: string;
  sessionId: string;
  transcript?: string;
  log?: string;
  task?: string;
  branch?: string;
  head: string;
  headRef: string;
  stash?: string;
  stashRef?: string;
  archivedAt: number;
  binned?: true;
  fromTip?: true;
  admin?: string;
  checkoutExpiredAt?: number;
  rebuilt?: Applied;
  note?: string;
};

export const binDays = 7;

const day = 24 * 60 * 60 * 1000;

export type Keeping = Omit<Archived, "note">;

export function recordPath(key: string): string {
  return join(archivedDir(), `${key}.json`);
}

export function notePath(key: string): string {
  return join(archivedDir(), `${key}.md`);
}

export function refFor(key: string, what: "head" | "stash"): string {
  return `refs/passe/archived/${key}/${what}`;
}

export function pendingPath(key: string) {
  return join(archivedDir(), key + ".pending");
}

export function reserveKey(base: string): string {
  mkdirSync(archivedDir(), { recursive: true });
  for (;;) {
    const key = freeKey(base);
    try { writeFileSync(pendingPath(key), "", { flag: "wx", mode: 0o600 }); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") continue;
      throw error;
    }
    if (!existsSync(recordPath(key))) return key;
    rmSync(pendingPath(key));
  }
}

export function freeKey(base: string): string {
  const stem = base || "session";
  if (!existsSync(recordPath(stem)) && !existsSync(pendingPath(stem))) return stem;
  for (let n = 2; n < 1000; n++) {
    const tried = `${stem}-${n}`;
    if (!existsSync(recordPath(tried)) && !existsSync(pendingPath(tried))) return tried;
  }
  return `${stem}-${Date.now()}`;
}

export function keep(record: Keeping, note?: string): Archived {
  mkdirSync(archivedDir(), { recursive: true });
  if (note !== undefined) atomic(notePath(record.key), note, true);
  write(record);
  return { ...record, note: noteOf(record.key) };
}

export function read(key: string): Archived | undefined {
  const record = readKeeping(key);
  return record ? { ...record, note: noteOf(record.key) } : undefined;
}

function readKeeping(key: string): Keeping | undefined {
  let raw: unknown;
  try { raw = JSON.parse(readStateText(recordPath(key))); } catch { return undefined; }
  return keepingOf(raw);
}

export function allWithoutNotes(): Keeping[] {
  let names: string[];
  try { names = readdirSync(archivedDir()); } catch { return []; }
  const out: Keeping[] = [];
  for (const name of names) {
    const record = name.endsWith(".json") ? readKeeping(name.slice(0, -5)) : undefined;
    if (record) out.push(record);
  }
  return out.sort((a, b) => b.archivedAt - a.archivedAt);
}

export function all(): Archived[] {
  const out: Archived[] = [];
  for (const record of records()) if (record) out.push(record);
  return out.sort((a, b) => b.archivedAt - a.archivedAt);
}

export function* records(): Generator<Archived | undefined> {
  let names: string[];
  try { names = readdirSync(archivedDir()); } catch { return; }
  for (const name of names) yield name.endsWith(".json") ? read(name.slice(0, -5)) : undefined;
}

export function binned(): Archived[] {
  return all().filter((record) => record.binned);
}

export function daysLeft(record: Pick<Archived, "archivedAt">, now: number): number {
  return Math.max(0, Math.ceil((record.archivedAt + binDays * day - now) / day));
}

export function expired(now: number): Archived[] {
  return binned().filter((record) => record.archivedAt + binDays * day <= now);
}

export function noteText(key: string): string | undefined {
  try { return readStateText(notePath(key)); } catch { return undefined; }
}

export function noteOf(key: string): string | undefined {
  const text = noteText(key);
  if (text === undefined) return undefined;
  const said = text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));
  return said.length === 0 ? undefined : said.slice(0, 2).join(" ");
}

export function markRebuilt(key: string, rebuilt: Applied | undefined): void {
  const record = read(key);
  if (!record) return;
  const { note: _note, rebuilt: _rebuilt, ...rest } = record;
  write(rebuilt ? { ...rest, rebuilt } : rest);
}

export function checkoutsOlderThan(days: number, now: number): Keeping[] {
  if (days <= 0) return [];
  return allWithoutNotes().filter((record) => record.admin && !record.binned && !record.rebuilt && record.archivedAt + days * day <= now);
}

export function rewrite(record: Keeping): void {
  write(record);
}

export function forgetRecord(key: string): void {
  rmSync(recordPath(key), { force: true });
}

export function forget(key: string): void {
  forgetRecord(key);
  rmSync(notePath(key), { force: true });
}

function write(record: Keeping): void {
  atomic(recordPath(record.key), JSON.stringify(record, null, 2) + "\n", true);
}

export function keepingOf(value: unknown): Keeping | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const one = value as Partial<Archived>;
  if (typeof one.key !== "string" || !one.key) return undefined;
  if (typeof one.cwd !== "string" || !one.cwd) return undefined;
  if (typeof one.worktree !== "string" || !one.worktree) return undefined;
  if (typeof one.main !== "string" || !one.main) return undefined;
  if (typeof one.head !== "string" || !one.head) return undefined;
  if (typeof one.headRef !== "string" || !one.headRef) return undefined;
  if (typeof one.archivedAt !== "number") return undefined;
  return {
    key: one.key,
    cwd: one.cwd,
    agent: legacyAgent(one.agent),
    worktree: one.worktree,
    ...(typeof one.repo === "string" ? { repo: one.repo } : {}),
    main: one.main,
    sessionId: typeof one.sessionId === "string" ? one.sessionId : "",
    ...(typeof one.transcript === "string" ? { transcript: one.transcript } : {}),
    ...(typeof one.log === "string" ? { log: one.log } : {}),
    ...(typeof one.task === "string" ? { task: one.task } : {}),
    ...(typeof one.branch === "string" ? { branch: one.branch } : {}),
    head: one.head,
    headRef: one.headRef,
    ...(typeof one.stash === "string" ? { stash: one.stash } : {}),
    ...(typeof one.stashRef === "string" ? { stashRef: one.stashRef } : {}),
    archivedAt: one.archivedAt,
    ...(one.binned === true ? { binned: true as const } : {}),
    ...(typeof one.admin === "string" ? { admin: one.admin } : {}),
    ...(typeof one.checkoutExpiredAt === "number" ? { checkoutExpiredAt: one.checkoutExpiredAt } : {}),
    ...(one.fromTip === true ? { fromTip: true as const } : {}),
    ...(one.rebuilt === "clean" || one.rebuilt === "conflicted" || one.rebuilt === "failed" || one.rebuilt === "none" ? { rebuilt: one.rebuilt } : {}),
  };
}
