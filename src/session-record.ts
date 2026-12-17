import { randomBytes } from "node:crypto";
import { appendFileSync, closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { isHost, type HostState } from "./session-host.ts";
import type { ModelPick } from "./models.ts";
import type { Agent } from "./agent.ts";
import { taskHome } from "./paths.ts";
import { completedStop, followsStep, keyOf, ownsRequest, read as readStop, recordPath, unask, type Parked } from "./parked.ts";
import { lockFolder } from "./workflow-lock.ts";
import { readStateText } from "./state-file.ts";

export type RecordState = "starting" | "live" | "leaving" | "parked" | "archived" | "ended" | "lost";
export type Intent = "park" | "schedule" | "archive" | "close" | "handoff" | "move" | "restart";
export type Step = "asked" | "noted" | "successor-ready" | "closed";
export type By = "window" | "command" | "session" | "check";
export type Difference = "not-in-scan" | "unreported" | "pane-gone" | "worktree-gone" | "scan-differs" | "report-differs";

export type Leaving = { intent: Intent; step: Step; askedAt: number; deadline: number; by: By; detail?: Record<string, unknown> };

export type Run = {
  worktree: string;
  machine?: string;
  pane?: string;
  hostExit?: HostState;
  wake?: { key: string; fingerprint: string; choice: ModelPick };
  guestBoot?: HostState["guestBoot"];
  expectedExit?: true;
  pid?: number;
  processStartedAt?: number;
  startedAt: number;
};

export type SessionRecord = {
  version: 1;
  id: string;
  origin: "launched" | "found";
  agent: Agent;
  harnessId?: string;
  transcript?: string;
  task?: string;
  previous?: string;
  handedToHarness?: string;
  model?: string;
  effort?: string;
  state: RecordState;
  since: number;
  reason?: string;
  leaving: Leaving | null;
  run: Run;
  runs: number;
  reporting?: boolean;
  leftPane?: string;
  differences?: Partial<Record<Difference, number>>;
  dismissed?: number;
  restoreProblem?: string;
};

export type JournalLine = {
  at: number;
  from: RecordState | null;
  to: RecordState | null;
  cause: string;
  by: By;
  detail?: Record<string, unknown>;
  refused?: string;
};

export type Report = {
  pid?: number;
  harnessId?: string;
  transcript?: string;
  cwd?: string;
  event?: string;
  activity?: string;
  driver?: string;
  childProcess?: boolean;
  ended?: boolean;
  reason?: string;
  at: number;
};

export type Fresh = Omit<SessionRecord, "version" | "id" | "state" | "since" | "leaving" | "runs"> & { state?: "starting" | "live" };
export type Changed = { ok: true; record: SessionRecord } | { ok: false; why: string };
export type Entry = { cause: string; by: By; detail?: Record<string, unknown> };

export const allowed: Record<RecordState, readonly RecordState[]> = {
  starting: ["live", "leaving", "lost", "ended"],
  live: ["leaving", "ended", "lost"],
  leaving: ["live", "starting", "parked", "archived", "ended", "lost"],
  parked: ["ended", "archived"],
  archived: ["ended"],
  ended: [],
  lost: ["starting", "ended"],
};

export const current: readonly RecordState[] = ["starting", "live", "leaving"];
export const startTimeSlackMs = 2_000;

export function handoffSuccessor(record: SessionRecord): string | undefined {
  if (record.state === "ended") return record.handedToHarness;
  const step = record.leaving;
  if (record.state !== "leaving" || step?.step !== "successor-ready" || (step.intent !== "handoff" && step.intent !== "move")) return undefined;
  const successor = step.detail?.successor;
  return typeof successor === "string" ? successor : undefined;
}

export function expectsHostExit(record: SessionRecord): boolean {
  if (record.run.expectedExit || handoffSuccessor(record)) return true;
  const leaving = record.leaving;
  if (record.state !== "leaving" || !leaving) return false;
  const { intent, step } = leaving;
  return (step === "noted" && (intent === "park" || intent === "schedule" || intent === "archive" || intent === "close"))
    || (step === "closed" && intent === "close");
}

export function isHandedOffProcess(previous: SessionRecord | undefined, seen: Pick<SessionRecord, "agent" | "harnessId" | "run">): boolean {
  if (previous?.state !== "ended" || !previous.handedToHarness || !previous.harnessId) return false;
  const run = previous.run;
  return previous.agent === seen.agent && previous.harnessId === seen.harnessId
    && run.worktree === seen.run.worktree && run.machine === seen.run.machine
    && run.pid !== undefined && run.pid === seen.run.pid
    && run.processStartedAt !== undefined && seen.run.processStartedAt !== undefined
    && Math.abs(run.processStartedAt - seen.run.processStartedAt) <= startTimeSlackMs;
}

export const steps: readonly Step[] = ["asked", "noted", "successor-ready", "closed"];

export function recordsHome(): string {
  return join(taskHome(), "sessions");
}

export function recordDir(id: string): string {
  if (!/^[0-9]{8}-[0-9]{6}-[a-z0-9]{4}$/.test(id)) throw new Error(`${id} is not a session record id.`);
  return join(recordsHome(), id);
}

export function newRecordId(now = new Date(), random = () => randomBytes(4).readUInt32BE(0)): string {
  const two = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
  return `${stamp}-${random().toString(36).padStart(4, "0").slice(-4)}`;
}

export function createRecord(fresh: Fresh, entry: Entry, now = Date.now()): SessionRecord {
  mkdirSync(recordsHome(), { recursive: true });
  for (let attempt = 0; ; attempt++) {
    const id = newRecordId(new Date(now));
    try { mkdirSync(recordDir(id)); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST" && attempt < 20) continue;
      throw error;
    }
    const record: SessionRecord = { version: 1, id, ...fresh, state: fresh.state ?? "starting", since: now, leaving: null, runs: 1 };
    writeRecord(record);
    journal(id, { at: now, from: null, to: record.state, ...entry });
    return record;
  }
}

export function readRecord(id: string): SessionRecord | undefined {
  try { return withMachine(JSON.parse(readStateText(join(recordDir(id), "record.json")))); }
  catch { return undefined; }
}

export function withMachine(record: SessionRecord): SessionRecord {
  if (!record.run) return record;
  const { vm, ...run } = record.run as Run & { vm?: string };
  return vm === undefined ? record : { ...record, run: { ...run, machine: run.machine ?? vm } };
}

let endedRecords = new Map<string, SessionRecord>();

export function allRecords(): SessionRecord[] {
  let names: string[];
  try { names = readdirSync(recordsHome()); } catch { return []; }
  const stillEnded = new Map<string, SessionRecord>();
  const out = names.flatMap((name) => {
    const record = endedRecords.get(name) ?? readRecord(name);
    if (!record?.run) return [];
    if (record.state === "ended") stillEnded.set(name, record);
    return [record];
  });
  endedRecords = stillEnded;
  return out;
}

const settled = new Set<string>();

function canStillBecome(from: RecordState, to: RecordState): boolean {
  const seen = new Set<RecordState>([from]);
  const next: RecordState[] = [from];
  while (next.length) {
    for (const state of allowed[next.pop()!]) {
      if (state === to) return true;
      if (!seen.has(state)) { seen.add(state); next.push(state); }
    }
  }
  return false;
}

export function recordsThatMayLeave(): SessionRecord[] {
  let names: string[];
  try { names = readdirSync(recordsHome()); } catch { return []; }
  return names.flatMap((name) => {
    if (settled.has(name)) return [];
    let record: SessionRecord | undefined;
    try { record = readRecord(name); } catch { return []; }
    if (!record) return [];
    if (record.state !== "leaving" && !canStillBecome(record.state, "leaving")) { settled.add(name); return []; }
    return [record];
  });
}

export function recordOfHarness(harnessId: string, among: readonly SessionRecord[] = allRecords()): SessionRecord | undefined {
  return among.filter((record) => record.harnessId === harnessId).sort((a, b) => b.since - a.since)[0];
}

export function recordsAt(worktree: string, among: readonly SessionRecord[] = allRecords()): SessionRecord[] {
  return among.filter((record) => record.run.worktree === worktree).sort((a, b) => a.run.startedAt - b.run.startedAt);
}

export function harnessOfRecord(id: string): string | undefined {
  return readReport(id)?.harnessId ?? readRecord(id)?.harnessId;
}

export function readJournal(id: string): JournalLine[] {
  let text: string;
  try { text = readFileSync(join(recordDir(id), "journal.jsonl"), "utf8"); } catch { return []; }
  return text.split("\n").flatMap((line) => {
    if (!line.trim()) return [];
    try { return [JSON.parse(line)]; } catch { return []; }
  });
}

export function readReport(id: string): Report | undefined {
  try { return JSON.parse(readFileSync(join(recordDir(id), "report.json"), "utf8")); }
  catch { return undefined; }
}

export function endUnstartedLaunch(seen: SessionRecord, hostExit: HostState, cause = "First launch ended without retry"): Changed {
  const now = Date.now();
  return amend(seen.id, { cause, by: "window" }, now, record => {
    if (record.runs !== seen.runs || record.run.pane !== seen.run.pane || record.run.pid !== undefined ||
        record.run.hostExit?.ready || record.run.hostExit?.pid !== undefined ||
        existsSync(join(recordDir(record.id), "report.json")) || (record.transcript && existsSync(record.transcript))) return "the launch changed";
    if (record.state === "ended" && record.run.hostExit?.phase === "launch-error") return record;
    if (record.state !== "starting") return "the session is no longer starting";
    return { ...record, state: "ended", since: now, reason: cause, run: { ...record.run, hostExit } };
  });
}

export function changeState(id: string, to: RecordState, entry: Entry, patch: Partial<SessionRecord> = {}, now = Date.now()): Changed {
  return amend(id, entry, now, (record) => {
    if (record.state === to) return { ...record, ...patch };
    if (!allowed[record.state].includes(to)) return `${record.state} cannot become ${to}`;
    const successor = to === "ended" ? handoffSuccessor(record) : undefined;
    const next: SessionRecord = { ...record, ...(to === "leaving" ? {} : { leaving: null }), ...patch, state: to, since: now };
    if (successor !== undefined) next.handedToHarness = successor;
    if (next.run.hostExit?.phase === "ended" && (to === "parked" || to === "archived" || to === "ended") && expectsHostExit(record)) {
      next.run = { ...next.run, expectedExit: true };
    }
    return next;
  });
}

export type Beginning = { intent: Intent; step?: Step; within: number; by: By; detail?: Record<string, unknown>; exclusive?: boolean; fromRun?: { pid: number; sessionId: string }; continues?: readonly Intent[] };

export const guestRestarted = "the guest restarted";

export function observeGuestBoot(seen: SessionRecord, state: HostState, now: number): void {
  const boot = state.guestBoot;
  if (!boot || !seen.run.machine || seen.state !== "live") return;
  const old = seen.run.guestBoot;
  const remember = state.phase === "ready" && !old;
  const lost = (state.phase === "outcome-unknown" || state.phase === "unknown-run") && old?.machineId === boot.machineId && old.bootId !== boot.bootId;
  if (!remember && !lost) return;
  amend(seen.id, { cause: remember ? "guest boot identified" : guestRestarted, by: "check" }, now, record => {
    if (record.state !== "live" || record.leaving || record.run.pane !== seen.run.pane || record.runs !== seen.runs) return "the observed run is no longer current";
    if (remember && !record.run.guestBoot) return { ...record, run: { ...record.run, guestBoot: boot } };
    if (!lost || record.run.guestBoot?.bootId !== old?.bootId || record.run.guestBoot?.machineId !== boot.machineId) return "the observed boot is no longer current";
    if (readReport(record.id)?.ended) return { ...record, state: "ended", since: now, reason: "session reported its end before the guest restarted" };
    return { ...record, state: "lost", since: now, reason: guestRestarted };
  });
}

export function beginLeaving(id: string, beginning: Beginning, entry: Entry, now = Date.now()): Changed {
  return amend(id, entry, now, (record) => {
    if (beginning.fromRun && (record.state !== "live" || record.harnessId !== beginning.fromRun.sessionId || record.run.pid !== beginning.fromRun.pid)) return "the selected run is no longer live";
    const under = record.state === "leaving" ? record.leaving : null;
    const running = under && under.deadline > now;
    if (running && !beginning.continues?.includes(under.intent) && (beginning.exclusive || under.intent !== beginning.intent)) {
      return `a ${under.intent} is already under way until ${new Date(under.deadline).toISOString()}`;
    }
    if (record.state !== "leaving" && !allowed[record.state].includes("leaving")) return `${record.state} cannot become leaving`;
    const leaving: Leaving = {
      intent: running && beginning.continues?.includes(under.intent) ? under.intent : beginning.intent,
      step: beginning.step ?? "asked",
      askedAt: Math.max(now, (under?.askedAt ?? -1) + 1),
      deadline: now + beginning.within,
      by: beginning.by,
      ...(beginning.detail ? { detail: beginning.detail } : {}),
    };
    return { ...record, state: "leaving", since: record.state === "leaving" ? record.since : now, leaving };
  });
}

export function advanceLeaving(id: string, step: Step, entry: Entry, extra: { within?: number; detail?: Record<string, unknown>; request?: Parked } = {}, now = Date.now()): Changed {
  return amend(id, entry, now, (record) => {
    if (extra.request && !followsStep(extra.request, record)) return "the requested step is no longer current";
    if (record.state !== "leaving" || !record.leaving) return `${record.state} has no step to advance`;
    if (steps.indexOf(step) < steps.indexOf(record.leaving.step)) return `the ${record.leaving.intent} is already at ${record.leaving.step}`;
    return {
      ...record,
      leaving: {
        ...record.leaving,
        step,
        ...(extra.within !== undefined ? { deadline: now + extra.within } : {}),
        ...(extra.detail ? { detail: { ...(record.leaving.detail ?? {}), ...extra.detail } } : {}),
      },
    };
  });
}

export function recoverInterruptedEnd(seen: SessionRecord, watchingSince: number, now: number): SessionRecord {
  const end = seen.leaving;
  if (seen.state !== "leaving" || end?.by !== "window" || end.step !== "asked" || end.askedAt >= watchingSince ||
      (end.intent !== "close" && end.intent !== "archive")) return seen;

  const file = recordPath(keyOf(seen.run.worktree));
  const missingRequest = () => {
    try { return !lstatSync(file, { throwIfNoEntry: false }); }
    catch { return false; }
  };
  if (!missingRequest()) return seen;
  const cause = `interrupted ${end.intent}: the previous window left no handoff request`;
  const done = amend(seen.id, { cause, by: "check" }, now, record => {
    const step = record.leaving;
    if (record.runs !== seen.runs || record.state !== "leaving" || step?.askedAt !== end.askedAt ||
        step.intent !== end.intent || step.step !== "asked" || !missingRequest()) return "the end request changed";
    return { ...record, state: "live", since: now, leaving: null, reason: cause };
  });
  return done.ok ? done.record : seen;
}

export function cancelStop(id: string, one: Parked, reason: string, by: By): Changed {
  const now = Date.now();
  return amend(id, { cause: `step abandoned: ${reason}`, by }, now, record =>
    ownsRequest(record, one) && followsStep(one, record)
      ? { ...record, state: "live", leaving: null, reason, since: now }
      : "the requested step is no longer current");
}

export function startRun(id: string, run: Run, entry: Entry, now = Date.now()): Changed {
  return amend(id, entry, now, (record) => {
    if (!allowed[record.state].includes("starting")) return `${record.state} cannot become starting`;
    const report = join(recordDir(id), "report.json");
    if (existsSync(report)) renameSync(report, join(recordDir(id), `report-run${record.runs}.json`));
    return { ...record, state: "starting", since: now, leaving: null, differences: {}, run, runs: record.runs + 1 };
  });
}

export function updateRecord(id: string, patch: Partial<SessionRecord>, entry: Entry, now = Date.now()): Changed {
  return amend(id, entry, now, (record) => ({ ...record, ...patch, state: record.state }));
}

export function note(id: string, entry: Entry, now = Date.now()): void {
  const record = readRecord(id);
  journal(id, { at: now, from: record?.state ?? null, to: record?.state ?? null, ...entry });
}

function amend(id: string, entry: Entry, now: number, change: (record: SessionRecord) => SessionRecord | string): Changed {
  if (!readRecord(id)) return { ok: false, why: `session record ${id} does not exist.` };
  const release = locked(recordDir(id));
  try {
    const record = readRecord(id);
    if (!record) return { ok: false, why: `session record ${id} does not exist.` };
    const next = change(record);
    if (typeof next === "string") {
      journal(id, { at: now, from: record.state, to: record.state, ...entry, refused: next });
      return { ok: false, why: `session record ${id}: ${next}.` };
    }
    writeRecord(next);
    journal(id, { at: now, from: record.state, to: next.state, ...entry });
    if (next.state !== record.state || next.leaving !== record.leaving) {
      const one = readStop(keyOf(record.run.worktree));
      if (one && one.parkedAt === undefined && ownsRequest(record, one) && !followsStep(one, next) && !(followsStep(one, record) && completedStop(one, next))) unask(one);
    }
    return { ok: true, record: next };
  } finally { release(); }
}

function locked(dir: string): () => void {
  const until = Date.now() + 3_000;
  for (;;) {
    try { return lockFolder(dir, "record.lock", "a change to this session record"); }
    catch (error) {
      if (Date.now() > until || !String((error as Error).message).includes("already running")) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
  }
}

function writeRecord(record: SessionRecord): void {
  const file = join(recordDir(record.id), "record.json");
  const temporary = `${file}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  const durable = isHost(record.run.pane);
  writeFileSync(temporary, JSON.stringify(record, null, 2) + "\n", { flush: durable });
  renameSync(temporary, file);
  if (durable) for (const dir of [recordDir(record.id), recordsHome()]) {
    const fd = openSync(dir, "r");
    try { fsyncSync(fd); } finally { closeSync(fd); }
  }
}

function journal(id: string, line: JournalLine): void {
  appendFileSync(join(recordDir(id), "journal.jsonl"), JSON.stringify(line) + "\n");
}
