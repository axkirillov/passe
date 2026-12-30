import { randomUUID } from "node:crypto";
import { FolderLockBusy, lockFolder } from "./folder-lock.ts";
import { legacyAgent } from "./harness-plugins.ts";
import { mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { slug, taskOf } from "./about.ts";
import type { Agent } from "./agent.ts";
import { parkedDir } from "./paths.ts";
import { readStateText } from "./state-file.ts";
import type { Intent, SessionRecord } from "./session-record.ts";
import type { Session } from "./line.ts";

export type Mode = "park" | "archive";

export type EndsTask = { completionId?: string; activity?: string; task?: string; session: Session };

export type Wake = { readonly [field: string]: unknown };

export type WakeWords = { text: string; from?: string };

export type Parked = {
  key: string;
  mode: Mode;
  cwd: string;
  agent: Agent;
  worktree: string;
  repo?: string;
  sessionId: string;
  recordId?: string;
  pid: number;
  transcript?: string;
  log?: string;
  task?: string;
  askedAt: number;
  notedAt?: number;
  parkedAt?: number;
  note?: string;
  model?: string;
  provider?: string;
  effort?: string;
  scheduling?: boolean;
  waitRequest?: unknown;
  binned?: true;
  endsTask?: EndsTask;
  wake?: Wake;
  wakeRevision?: string;
  checkedAt?: number;
  readyAt?: number;
  transcriptFrom?: number;
  resentAt?: number;
  stalled?: Stalled;
  message?: WakeWords;
};

export type Stalled = "missing" | "ignored";

export type Asking = Omit<Parked, "key" | "askedAt" | "notedAt" | "parkedAt" | "note" | "checkedAt" | "readyAt" | "resentAt" | "stalled" | "message">;

export function keyOf(cwd: string): string {
  return slug(taskOf(cwd));
}

export function recordPath(key: string): string {
  return join(parkedDir(), `${key}.json`);
}

export function notePath(key: string): string {
  return join(parkedDir(), `${key}.md`);
}

export function ask(one: Asking, now = Date.now()): Parked {
  const key = keyOf(one.cwd);
  return changePark(key, () => {
    const record: Parked = { ...one, key, askedAt: now, ...(one.wake && { wakeRevision: randomUUID() }) };
    rmSync(notePath(key), { force: true });
    write(record);
    return record;
  });
}

export function noted(key: string, note: string, now = Date.now()): Parked | undefined {
  return changePark(key, () => {
    if (!note.trim()) throw new Error("the note for the next session is empty.");
    const record = read(key);
    if (!record) return undefined;
    const file = notePath(key);
    writeFileSync(`${file}.${process.pid}`, note);
    renameSync(`${file}.${process.pid}`, file);
    const next = { ...record, notedAt: now };
    write(next);
    return next;
  });
}

export function settled(key: string, now = Date.now()): Parked | undefined {
  return changePark(key, () => {
    const record = read(key);
    if (!record) return undefined;
    const next = { ...record, parkedAt: now };
    write(next);
    return next;
  });
}

export function chased(one: Parked, change: { resentAt?: number; stalled?: Stalled }): Parked | undefined {
  return changePark(one.key, () => {
    const record = pendingRequest(one);
    if (!record || record.notedAt !== undefined) return undefined;
    const { stalled: _stalled, ...rest } = record;
    const next: Parked = { ...rest, ...change };
    write(next);
    return next;
  });
}

export function scheduleOn(key: string, wake: Wake): Parked | undefined {
  return changePark(key, () => {
    const record = read(key);
    if (!record) return undefined;
    const { checkedAt: _checked, readyAt: _ready, ...rest } = record;
    const next: Parked = { ...rest, wake, wakeRevision: randomUUID() };
    write(next);
    return next;
  });
}

export function unschedule(key: string): Parked | undefined {
  return changePark(key, () => {
    const record = read(key);
    if (!record?.wake) return undefined;
    const { wake: _wake, wakeRevision: _revision, checkedAt: _checked, readyAt: _ready, scheduling: _scheduling, waitRequest: _request, ...rest } = record;
    write(rest);
    return rest;
  });
}

export function leaveMessage(key: string, message: WakeWords): Parked | undefined {
  return changePark(key, () => {
    const record = read(key);
    if (!record) return undefined;
    const { message: _message, ...rest } = record;
    const next: Parked = message.text.trim() ? { ...rest, message } : rest;
    write(next);
    return next;
  });
}

export function checked(key: string, now: number, ready: boolean, expected?: Pick<Parked, "sessionId" | "wakeRevision">): Parked | undefined {
  let release: () => void;
  try { release = lockPark(key); }
  catch (error) {
    if (error instanceof FolderLockBusy) return undefined;
    throw error;
  }
  try {
    const record = read(key);
    if (expected && (expected.sessionId !== record?.sessionId || expected.wakeRevision !== record?.wakeRevision)) return undefined;
    if (!record?.wake || record.readyAt !== undefined) return record;
    const next: Parked = { ...record, checkedAt: now, ...(ready ? { readyAt: now } : {}) };
    write(next);
    return next;
  } finally { release(); }
}

type Owner = Pick<Parked, "agent" | "sessionId" | "pid" | "recordId">;

export function sameOwner(a: Owner, b: Owner): boolean {
  return a.agent === b.agent && a.pid === b.pid && (a.recordId && b.recordId ? a.recordId === b.recordId : a.sessionId === b.sessionId);
}

export function pendingIntent(one: Parked): Intent {
  return one.mode === "archive" ? (one.binned ? "close" : "archive") : (one.scheduling ? "schedule" : "park");
}

export function ownsRequest(record: SessionRecord, one: Parked): boolean {
  if (one.recordId) return one.recordId === record.id;
  return one.agent === record.agent && one.sessionId === record.harnessId && (record.run.pid === undefined || one.pid === record.run.pid);
}

export function followsStep(one: Parked, record: SessionRecord): boolean {
  const step = record.leaving;
  return record.state === "leaving" && !!step && step.intent === pendingIntent(one) && (step.step === "asked" || step.step === "noted") && (!one.recordId || step.askedAt === one.askedAt);
}

export function completedStop(one: Parked, record: SessionRecord): boolean {
  return one.mode === "park" ? record.state === "parked" : record.state === "archived" && one.notedAt !== undefined;
}

export function pendingRequest(one: Parked): Parked | undefined {
  const still = read(one.key);
  return still && still.parkedAt === undefined && sameOwner(still, one) && still.recordId === one.recordId && still.mode === one.mode && still.askedAt === one.askedAt ? still : undefined;
}

export function unask(one: Parked): void {
  if (pendingRequest(one)) forget(one.key);
}

export function read(key: string): Parked | undefined {
  let raw: unknown;
  try { raw = JSON.parse(readStateText(recordPath(key))); } catch { return undefined; }
  return parkedOf(raw);
}

export function all(): Parked[] {
  return allWithoutNotes().map((record) => ({ ...record, note: noteOf(record.key) }));
}

export function allWithoutNotes(): Parked[] {
  let names: string[];
  try { names = readdirSync(parkedDir()); } catch { return []; }
  const out: Parked[] = [];
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    const record = read(name.slice(0, -5));
    if (record) out.push(record);
  }
  return out;
}

export function waiting(mode?: Mode): Parked[] {
  return all().filter((one) => one.parkedAt === undefined && (mode === undefined || one.mode === mode));
}

export function parked(): Parked[] {
  return settledParks().filter((one) => one.wake === undefined);
}

export function scheduled(): Parked[] {
  return settledParks().filter((one) => one.wake !== undefined);
}

export function settledParks(): (Parked & { parkedAt: number })[] {
  return all()
    .filter((one): one is Parked & { parkedAt: number } => one.mode === "park" && one.parkedAt !== undefined)
    .sort((a, b) => b.parkedAt - a.parkedAt);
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

export function forget(key: string): void {
  return changePark(key, () => {
    rmSync(recordPath(key), { force: true });
  });
}

function changePark<T>(key: string, change: () => T): T {
  const release = lockPark(key);
  try { return change(); }
  finally { release(); }
}

function lockPark(key: string): () => void {
  const lock = () => lockFolder(parkedDir(), `${key}.change.lock`, "a parking record change");
  try { return lock(); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    mkdirSync(parkedDir(), { recursive: true });
    return lock();
  }
}

function write(record: Parked): void {
  const file = recordPath(record.key);
  const scratch = `${file}.${process.pid}`;
  writeFileSync(scratch, JSON.stringify(record, null, 2) + "\n");
  renameSync(scratch, file);
}

export function parkedOf(value: unknown): Parked | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const one = value as Partial<Parked> & { condition?: unknown };
  if (typeof one.key !== "string" || !one.key) return undefined;
  if (typeof one.cwd !== "string" || !one.cwd) return undefined;
  if (typeof one.worktree !== "string" || !one.worktree) return undefined;
  if (typeof one.sessionId !== "string" || !one.sessionId) return undefined;
  if (typeof one.pid !== "number") return undefined;
  if (typeof one.askedAt !== "number") return undefined;
  return {
    key: one.key,
    mode: one.mode === "archive" ? "archive" : "park",
    cwd: one.cwd,
    agent: legacyAgent(one.agent),
    worktree: one.worktree,
    ...(typeof one.repo === "string" ? { repo: one.repo } : {}),
    sessionId: one.sessionId,
    ...(typeof one.recordId === "string" ? { recordId: one.recordId } : {}),
    pid: one.pid,
    ...(typeof one.transcript === "string" ? { transcript: one.transcript } : {}),
    ...(typeof one.log === "string" ? { log: one.log } : {}),
    ...(typeof one.task === "string" ? { task: one.task } : {}),
    askedAt: one.askedAt,
    ...(typeof one.notedAt === "number" ? { notedAt: one.notedAt } : {}),
    ...(typeof one.parkedAt === "number" ? { parkedAt: one.parkedAt } : {}),
    ...(typeof one.model === "string" ? { model: one.model } : {}),
    ...(typeof one.provider === "string" ? { provider: one.provider } : {}),
    ...(typeof one.effort === "string" ? { effort: one.effort } : {}),
    ...(one.scheduling === true ? { scheduling: true } : {}),
    ...(one.waitRequest !== undefined ? { waitRequest: one.waitRequest } : typeof one.condition === "string" && one.condition.trim() ? { waitRequest: { condition: one.condition.trim() } } : {}),
    ...(one.binned === true ? { binned: true as const } : {}),
    ...(endsTaskOf(one.endsTask) ? { endsTask: endsTaskOf(one.endsTask) } : {}),
    ...(wakeOf(one.wake) ? { wake: wakeOf(one.wake) } : {}),
    ...(typeof one.wakeRevision === "string" ? { wakeRevision: one.wakeRevision } : {}),
    ...(typeof one.checkedAt === "number" ? { checkedAt: one.checkedAt } : {}),
    ...(typeof one.readyAt === "number" ? { readyAt: one.readyAt } : {}),
    ...(typeof one.transcriptFrom === "number" ? { transcriptFrom: one.transcriptFrom } : {}),
    ...(typeof one.resentAt === "number" ? { resentAt: one.resentAt } : {}),
    ...(one.stalled === "missing" || one.stalled === "ignored" ? { stalled: one.stalled } : {}),
    ...(wakeWordsOf(one.message) ? { message: wakeWordsOf(one.message) } : {}),
  };
}

function wakeWordsOf(value: unknown): WakeWords | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { text, from } = value as { text?: unknown; from?: unknown };
  if (typeof text !== "string" || !text.trim()) return undefined;
  return { text, ...(typeof from === "string" && from ? { from } : {}) };
}

export function endsTaskOf(value: unknown): EndsTask | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const one = value as { completionId?: unknown; activity?: unknown; task?: unknown; session?: Partial<Session> };
  if (typeof one.session !== "object" || one.session === null || typeof one.session.worktree !== "string" || typeof one.session.cwd !== "string") return undefined;
  return { ...(typeof one.completionId === "string" ? { completionId: one.completionId } : {}), ...(typeof one.activity === "string" && one.activity ? { activity: one.activity } : {}), ...(typeof one.task === "string" ? { task: one.task } : {}), session: one.session as Session };
}

export function wakeOf(value: unknown): Wake | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Wake : undefined;
}
