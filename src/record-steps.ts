import type { Agent } from "./agent.ts";
import { launcher } from "./launch-record.ts";
import { inspectHost, isHost, type HostState } from "./session-host.ts";
import type { Session } from "./line.ts";
import { restartWords, type Restart } from "./rowmenu.ts";
import { ask, completedStop, followsStep, keyOf, ownsRequest, pendingRequest, read as readStop, sameOwner, unask, type Asking, type Parked } from "./parked.ts";
import {
  advanceLeaving, allRecords, beginLeaving, cancelStop, changeState, createRecord, current, readRecord, recordOfHarness, recordsThatMayLeave, startRun,
  type Beginning, type By, type Intent, type RecordState, type SessionRecord, type Step,
} from "./session-record.ts";

const minute = 60_000;

export type HostFacts = Readonly<Record<string, HostState>>;

function hostStateOf(record: SessionRecord | undefined, pane: string, facts?: HostFacts): HostState {
  return record?.run.hostExit ?? (record && facts?.[record.id]) ?? inspectHost(pane);
}

export const stepWithin: Record<Intent, number> = {
  park: 60 * minute,
  schedule: 60 * minute,
  archive: 60 * minute,
  close: 60 * minute,
  handoff: 15 * minute,
  move: 24 * 60 * minute,
  restart: 24 * 60 * minute,
};

export type Identity = Pick<Session, "agent" | "sessionId" | "pid"> & { cwd?: string; address?: string; recordId?: string };
export type Begun = { ok: true; id: string; askedAt: number } | { ok: false; why: string; refusedId?: string };

function linkedRecord(session: Identity): SessionRecord | undefined {
  const record = session.recordId ? readRecord(session.recordId) : undefined;
  if (!record || !current.includes(record.state)) return undefined;
  const hosted = isHost(session.address);
  if (isHost(record.run.pane) !== hosted) return undefined;
  const same = hosted ? record.run.pane === session.address : record.harnessId === session.sessionId && record.run.pid === session.pid;
  return same ? record : undefined;
}

export function recordOfSession(session: Identity, among?: readonly SessionRecord[]): SessionRecord | undefined {
  return (among ? undefined : linkedRecord(session)) ?? recordAmong(session, among ?? allRecords());
}

function recordAmong(session: Identity, among: readonly SessionRecord[]): SessionRecord | undefined {
  const hosted = isHost(session.address);
  const live = among.filter(record => current.includes(record.state) && isHost(record.run.pane) === hosted).sort((a, b) => b.since - a.since);
  if (hosted) return live.find(record => record.run.pane === session.address);
  return live.find((record) => record.harnessId === session.sessionId && record.run.pid === session.pid)
    ?? live.find((record) => record.harnessId === session.sessionId && record.run.pid === undefined)
    ?? live.find((record) => record.harnessId === session.sessionId)
    ?? live.find((record) => record.run.pid === session.pid && record.agent === session.agent && (!session.cwd || record.run.worktree === session.cwd));
}

export function ensureRecord(session: Session, by: By = launcher()): SessionRecord {
  const known = recordOfSession(session);
  if (known) return known;
  return createRecord({
    origin: "found",
    agent: session.agent,
    harnessId: session.sessionId,
    ...(session.model ? { model: session.model } : {}),
    ...(session.effort ? { effort: session.effort } : {}),
    state: "live",
    run: {
      worktree: session.cwd,
      ...(session.machine ? { machine: session.machine } : {}),
      ...(session.address ? { pane: session.address } : {}),
      pid: session.pid,
      startedAt: session.startedAt ?? Date.now(),
    },
  }, { cause: "recorded when a step began", by, detail: { pid: session.pid } });
}

export function beginStep(session: Session, intent: Intent, options: Partial<Beginning> & { cause?: string; recordId?: string } = {}): Begun {
  try {
    const id = options.recordId ?? ensureRecord(session, options.by).id;
    const done = beginLeaving(id, {
      intent,
      within: options.within ?? stepWithin[intent],
      by: options.by ?? launcher(),
      ...(options.step ? { step: options.step } : {}),
      ...(options.detail ? { detail: options.detail } : {}),
      ...(options.exclusive ? { exclusive: true } : {}),
      ...(options.fromRun && { fromRun: options.fromRun }),
      ...(options.continues ? { continues: options.continues } : {}),
    }, { cause: options.cause ?? `${intent} ${options.step ?? "asked"}`, by: options.by ?? launcher(), detail: { intent } });
    return done.ok ? { ok: true, id, askedAt: done.record.leaving!.askedAt } : { ok: false, why: done.why, refusedId: id };
  } catch (error) {
    return { ok: false, why: `could not record the ${intent} step: ${message(error)}` };
  }
}

export function quietStep(session: Session, intent: Intent, options: Partial<Beginning> & { cause?: string } = {}): string | undefined {
  const begun = beginStep(session, intent, options);
  if (begun.ok) return begun.id;
  complain(begun.why);
  return undefined;
}

export function advanceStep(session: Identity, step: Step, cause: string, extra: { within?: number; detail?: Record<string, unknown>; by?: By } = {}): void {
  quietly(`note ${cause}`, () => {
    const record = recordOfSession(session);
    if (record?.state !== "leaving") return;
    advanceLeaving(record.id, step, { cause, by: extra.by ?? launcher() }, extra);
  });
}

export function recordExpoHandoff(expo: Identity, successor: string): void {
  quietly("record the expo handoff", () => {
    const record = recordOfHarness(expo.sessionId);
    if (!record || record.run.worktree !== expo.cwd || !current.includes(record.state)) return;
    const by = launcher();
    const done = beginLeaving(record.id, {
      intent: "handoff", step: "successor-ready", detail: { successor }, within: stepWithin.handoff, by,
    }, { cause: "expo successor ready", by, detail: { successor } });
    if (!done.ok) complain(done.why);
  });
}

export function noteStep(session: Session, intent: Intent, cause: string, request?: Parked): Begun {
  const record = request?.recordId ? readRecord(request.recordId) : recordOfSession(session);
  if (request?.recordId || record?.leaving?.intent === intent) {
    if (!record) return { ok: false, why: "the requested session record no longer exists" };
    const done = advanceLeaving(record.id, "noted", { cause, by: launcher() }, { request });
    return done.ok ? { ok: true, id: record.id, askedAt: done.record.leaving!.askedAt } : done;
  }
  return beginStep(session, intent, { recordId: session.recordId, step: "noted", cause });
}

export function requestStop(asking: Asking, step: Extract<Begun, { ok: true }>): Parked {
  const previous = readStop(keyOf(asking.cwd));
  if (previous && previous.parkedAt === undefined && !sameOwner(asking, previous)) discardStop(previous, "another session requested the worktree");
  return ask({ ...asking, recordId: step.id }, step.askedAt);
}

export function discardStop(one: Parked, why: string): void {
  if (!pendingRequest(one)) return;
  const record = one.recordId ? readRecord(one.recordId) : recordOfSession(one);
  if (record && ownsRequest(record, one) && followsStep(one, record)) cancelStop(record.id, one, why, launcher());
  unask(one);
}

export function currentStop(one: Parked, sessions: readonly Session[], facts?: HostFacts): boolean {
  if (!pendingRequest(one)) return false;
  if (sessions.some(s => !s.unseen && !sameOwner(s, one) && keyOf(s.cwd) === one.key)) {
    discardStop(one, "another session occupies the worktree");
    return false;
  }
  const record = one.recordId ? readRecord(one.recordId) : allRecords().filter(r => ownsRequest(r, one) && keyOf(r.run.worktree) === one.key).sort((a, b) => b.since - a.since)[0];
  const pane = record?.run.pane;
  if (pane && isHost(pane) && !sessions.some(s => s.address === pane)) {
    const state = hostStateOf(record, pane, facts);
    if (state.phase !== "ended" && state.phase !== "launch-error") return false;
  }
  const legacy = !one.recordId && (!record || record.state === "live" && record.since <= one.askedAt);
  if (!legacy && !(record && (followsStep(one, record) || completedStop(one, record)))) {
    unask(one);
    return false;
  }
  return true;
}

export function pendingProcessAlive(one: Parked, localAlive: (pid: number) => boolean, facts?: HostFacts): boolean {
  const record = one.recordId ? readRecord(one.recordId) : undefined;
  const pane = record?.run.pane;
  if (!pane || !isHost(pane)) return localAlive(one.pid);
  return !["ended", "launch-error"].includes(hostStateOf(record, pane, facts).phase);
}

export function abandonStep(session: Identity, why: string, patch: Partial<SessionRecord> = {}, only?: readonly Intent[]): void {
  quietly("put the session back to live", () => {
    const record = recordOfSession(session);
    if (record?.state !== "leaving") return;
    if (only && (!record.leaving || !only.includes(record.leaving.intent))) return;
    changeState(record.id, "live", { cause: `step abandoned: ${why}`, by: launcher(), detail: { intent: record.leaving?.intent ?? null } }, { ...patch, reason: why });
  });
}

export function finishStep(session: Identity & { recordId?: string }, to: Extract<RecordState, "parked" | "archived" | "ended">, cause: string, patch: Partial<SessionRecord> = {}, facts?: HostFacts): void {
  quietly(`record that the session is ${to}`, () => {
    const record = session.recordId ? readRecord(session.recordId) : recordOfSession(session);
    if (!record || !current.includes(record.state)) return;
    const pane = record.run.pane;
    if (pane && isHost(pane)) {
      const known = facts?.[record.id];
      const hostExit = known && ["ended", "launch-error"].includes(known.phase) ? known : inspectHost(pane);
      if (hostExit.phase !== "ended" && hostExit.phase !== "launch-error") return;
      patch = { ...patch, run: { ...record.run, hostExit } };
    }
    changeState(record.id, to, { cause, by: launcher(), detail: { intent: record.leaving?.intent ?? null } }, patch);
  });
}

export function leftPaneOf(session: Identity): string | undefined {
  try { return recordOfSession(session)?.leftPane; } catch { return undefined; }
}

export type Restarting = { id: string; harnessId: string; agent: Agent; want: Restart; answered?: number };

export function restartsWanted(rows?: readonly { recordId?: string }[]): Restarting[] {
  const among = rows ? rows.flatMap(({ recordId }) => recordId ? readRecord(recordId) ?? [] : []) : recordsThatMayLeave();
  return among.flatMap((record) => {
    const leaving = record.state === "leaving" ? record.leaving : null;
    const want = leaving?.intent === "restart" ? leaving.detail?.want as Restart | undefined : undefined;
    if (!want || !record.harnessId) return [];
    const answered = leaving!.detail?.answered;
    return [{ id: record.id, harnessId: record.harnessId, agent: record.agent, want, ...(typeof answered === "number" ? { answered } : {}) }];
  });
}

export function restartWanted(session: Identity): Restart | undefined {
  return restartsWanted(session.recordId ? [session] : undefined).find((one) => one.harnessId === session.sessionId)?.want;
}

export function wantRestart(session: Session, want: Restart): void {
  quietStep(session, "restart", { detail: { want }, cause: `restart ${restartWords(want)} asked` });
}

export function restartAnswered(id: string, answered: number): void {
  quietly("note the request answer", () => {
    const record = readRecord(id);
    if (record?.state !== "leaving" || record.leaving?.intent !== "restart") return;
    advanceLeaving(id, "asked", { cause: "request answered", by: launcher() }, { detail: { answered } });
  });
}

export function restartRecord(session: Session, want: Restart): string | undefined {
  return quietStep(session, "restart", { step: "closed", detail: { want }, cause: `restarting ${restartWords(want)}` });
}

export function restartedRun(id: string | undefined, session: Session, want: Restart): void {
  if (!id) return;
  quietly("record the restart", () => {
    const record = readRecord(id);
    if (!record) return;
    startRun(id, {
      worktree: session.cwd,
      ...(record.run.machine ? { machine: record.run.machine } : {}),
      ...(session.address ? { pane: session.address } : {}),
      startedAt: Date.now(),
    }, { cause: `restarted ${restartWords(want)}`, by: launcher() });
  });
}

function complain(why: string): void {
  process.stderr.write(`passe: session record: ${why}\n`);
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function quietly<T>(what: string, act: () => T): T | undefined {
  try { return act(); }
  catch (error) {
    complain(`could not ${what}: ${message(error)}`);
    return undefined;
  }
}
