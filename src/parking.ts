import { existsSync } from "node:fs";

import { linked, taskOf } from "./about.ts";
import { harnessOf } from "./agent.ts";
import { heldByRelay } from "./border.ts";
import type { Session } from "./line.ts";
import { doneLines, handoffPrompt, logLines, transcriptList } from "./handoff-context.ts";
import { openSession, runtime, transcriptOf, type Result, type Runtime } from "./lifecycle.ts";
import { modelFor, modelPick, pickFlags, type ModelPick } from "./models.ts";
import { claimed, dir as logDir, idOf, open as logFor, roundFor } from "./log.ts";
import { adopt, handOver, matches, read as readWorkflow, type Owner, type Run } from "./workflow-run.ts";
import { endSession, rememberSession, taskIdFor } from "./task-history.ts";
import { forget, keyOf, noted, notePath, parked, pendingIntent, read, sameOwner, scheduleOn, settled, waiting as waitingStops, type Asking, type Parked, type Wake } from "./parked.ts";
import { backendOf } from "./multiplexer.ts";
import { onMachine } from "./machine.ts";
import { endUnstartedLaunch, readRecord, recordsAt } from "./session-record.ts";
import { confirmLaunchFailure, hostDetail } from "./session-host.ts";
import { wakeAttempt, wakeFingerprint } from "./wake-launch.ts";
import { lockFolder, lockWorkflow } from "./workflow-lock.ts";
import { parkedDir, requestOf, roundDir } from "./paths.ts";
import { waiting } from "./waiting.ts";
import { parkedPick } from "./rowmenu.ts";
import { closeSession } from "./teardown.ts";
import type { SendLater, Sent } from "./send.ts";
import { sameParkingSession, withParkingTarget, type ParkingLookup } from "./parking-target.ts";
import { beginStep, currentStop, discardStop, finishStep, noteStep, pendingProcessAlive, requestStop, type HostFacts } from "./record-steps.ts";

const wakeNote = 'Start the note with “Why wake: ” and one sentence on what happens if the work waits and what needs checking when it resumes.';

export const parkMessage = [
  "This session is being parked.",
  "First bring your log up to date, so it says where the work really stands.",
  "Then write a note to a markdown file: the instruction for whoever opens this work next — what you were in the middle of, what the next step is, and anything left loose.",
  wakeNote,
  "Then run `passe park --message <file.md>` as your last action and do nothing after it: passe closes this session once it has run, and the note is what the next session is handed.",
  "Do not open a relay window and do not reply.",
].join(" ");

export type WaitStep = { label: string; doing: string; menu: string };

export type WaitStop = {
  how: "wait";
  verb: string;
  message: string;
  asked: string;
  step: WaitStep;
  wake?: Wake;
  condition?: string;
  parkOnly?: true;
  relay?: string;
};

export type Stop = { how: "park" } | WaitStop;

export function park(session: Session, send: SendLater): Promise<Result> {
  return askToStop(session, { how: "park" }, send);
}

export function askToStop(source: Session, stop: Stop, send: SendLater, lookup: ParkingLookup & { acceptOriginal?: (row: Session) => Promise<Session> } = {}): Promise<Result> {
  return withParkingTarget(source, async row => {
    if (row.parking || row.archiving) return { ok: true, note: `${row.worktree} is already being ${row.archiving ? "archived" : "parked"}.` };
    const session = lookup.acceptOriginal && sameParkingSession(row, source) ? await lookup.acceptOriginal(row) : row;
    if (!sameParkingSession(session, row)) return { ok: false, why: "The selected session changed. Check the current session and try again." };
    return askSelectedToStop(session, stop, send, row.recordId);
  }, lookup);
}

export function parkCurrentSession(row: Session, send: SendLater): Promise<Result> {
  return askSelectedToStop(row, { how: "park" }, send, row.recordId, true);
}

export function askThisToStop(session: Session, stop: WaitStop, send: SendLater): Promise<Result> {
  return askSelectedToStop(session, stop, send, session.recordId, !!stop.relay);
}

async function askSelectedToStop(session: Session, stop: Stop, send: SendLater, recordId?: string, exclusive = false): Promise<Result | { ok: false; why: string; refusedId: string }> {
  const verb = stop.how === "park" ? "park" : stop.verb;
  if (!session.address) return { ok: false, why: `${session.worktree} has no pane — nothing was ${verb.endsWith("e") ? `${verb}d` : `${verb}ed`}.` };
  const relayStop = stop.how === "wait" && stop.relay !== undefined;
  if (!relayStop && heldByRelay(session)) return { ok: false, why: `${session.worktree} has an unanswered relay; ${stop.how === "park" ? "parking" : stop.step.label.toLowerCase()} is held until you answer it.` };
  const asking = askingFor(session);
  if (!asking.ok) return asking;
  const scheduling = stop.how === "wait" && !stop.parkOnly;
  const intent = scheduling ? "schedule" : "park";
  const detail = stop.how === "park" ? { how: "park" } : { how: verb, ...stop.step, ...(stop.relay !== undefined ? { round: stop.relay } : {}) };
  const begun = beginStep(session, intent, { recordId, exclusive, detail, cause: `${verb} asked` });
  if (!begun.ok) return { ok: false, why: `${session.worktree} was not asked to ${verb}: ${begun.why}`, ...(begun.refusedId ? { refusedId: begun.refusedId } : {}) };
  const request = requestStop({
    ...asking.record,
    ...(stop.how === "wait" && stop.wake ? { wake: stop.wake } : {}),
    ...(scheduling ? { scheduling: true } : {}),
    ...(stop.how === "wait" && stop.condition ? { condition: stop.condition } : {}),
  }, begun);
  const sent: Sent = await send(session, stop.how === "park" ? parkMessage : stop.message).catch(error => ({ ok: false as const, why: String(error) }));
  if (!sent.ok) {
    if (sent.uncertain) return { ok: false, uncertain: true, why: `${sent.why} The ${verb} request is still waiting for its handoff note.` };
    discardStop(request, `the ${verb} message was not sent: ${sent.why}`);
    return { ok: false, why: `${session.worktree} was not asked to ${verb}: ${sent.why}` };
  }
  if (stop.how === "park") return { ok: true, note: `${session.worktree} is writing its handoff, then it stops.` };
  return { ok: true, note: `${session.worktree} ${stop.asked}` };
}

export function parkCaller(session: Session, note: string, wake?: Wake): Result {
  if (!note.trim()) return { ok: false, why: "the note for the next session is empty." };
  const key = keyOf(session.cwd);
  const pending = read(key);
  const asked = pending && pending.parkedAt === undefined && sameOwner(pending, session) ? pending : undefined;
  if (asked?.mode === "archive") {
    return { ok: false, why: `${session.worktree} is being archived; run passe archive --message <file.md> instead.` };
  }
  const asking = asked ? undefined : askingFor(session);
  if (asking && !asking.ok) return asking;
  const step = noteStep(session, asked ? pendingIntent(asked) : wake ? "schedule" : "park", "passe park ran", asked);
  if (!step.ok) return step;
  if (asking) requestStop({ ...asking.record, ...(wake ? { scheduling: true } : {}) }, step);
  const condition = asked?.condition;
  if (wake) scheduleOn(key, condition && "command" in wake ? { ...wake, waitingOn: condition } : wake);
  const record = noted(key, note);
  if (!record) return { ok: false, why: `${session.worktree} lost its parking record; run this again.` };
  if (!record.wake) return { ok: true, note: `${session.worktree} is parked. Passe closes this session now; stop here.` };
  return { ok: true, note: `${session.worktree} ${waiting().stopped(record)}. Passe closes this session now; stop here.` };
}

export function askingFor(session: Session): { ok: true; record: Asking } | { ok: false; why: string } {
  const transcript = transcriptOr(session);
  const log = logOr(session);
  const task = taskOr(session);
  try {
    const id = log ? idOf(log) : undefined;
    if (id) rememberSession(id, session, transcript);
  } catch (e) { return { ok: false, why: `could not save task history: ${e instanceof Error ? e.message : String(e)}` }; }
  return {
    ok: true,
    record: {
      mode: "park",
      cwd: session.cwd,
      agent: session.agent,
      worktree: session.worktree,
      ...(session.repo ? { repo: session.repo } : {}),
      sessionId: session.sessionId,
      pid: session.pid,
      ...(transcript ? { transcript } : {}),
      ...(log ? { log } : {}),
      ...(task ? { task } : {}),
      ...(session.model ? { model: session.model } : {}),
      ...(session.provider ? { provider: session.provider } : {}),
      ...(session.effort ? { effort: session.effort } : {}),
    },
  };
}

export type Settling = {
  sessions: Session[];
  close?: (session: Session) => { ok: boolean; why?: string };
  alive?: (pid: number) => boolean;
  hostFacts?: HostFacts;
};

export function running(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as { code?: string }).code === "EPERM";
  }
}

export function settleParking({ sessions, close = closeSession, alive = running, hostFacts }: Settling): Result[] {
  const out: Result[] = [];
  const held = waitingStops("park");
  if (held.length === 0) return out;
  for (const one of held) {
    if (!currentStop(one, sessions, hostFacts)) continue;
    const live = sessions.find(s => sameOwner(s, one));
    if (one.notedAt === undefined) {
      if (live) {
        if (waiting().abandoned(one, live)) discardStop(one, "the session moved past the relay");
        continue;
      }
      if (pendingProcessAlive(one, alive, hostFacts)) continue;
      finishStep(one, "parked", "ended before it ran passe park; parked without a handoff", {}, hostFacts);
      const why = finishParking(one.key);
      out.push(why ? { ok: false, why } : { ok: true, note: `${one.worktree} ended before it ran passe park; it is parked without a handoff.` });
      continue;
    }
    if (live) {
      const done = close(live);
      if (!done.ok) {
        out.push({ ok: false, why: `${one.worktree} wrote its handoff but would not close: ${done.why ?? "unknown"}` });
        continue;
      }
    }
    finishStep(one, "parked", one.wake ? "scheduled" : "parked");
    const why = finishParking(one.key);
    out.push(why ? { ok: false, why } : { ok: true, note: `${one.worktree} is ${one.wake ? "scheduled" : "parked"}.` });
  }
  return out;
}

function finishParking(key: string): string | undefined {
  const record = settled(key);
  const id = record?.log ? idOf(record.log) : undefined;
  if (!record || !id) return;
  try { endSession(id, record, record.parkedAt); }
  catch (e) { return `${record.worktree} is parked, but task history could not be updated: ${e instanceof Error ? e.message : String(e)}`; }
}

export function wakeMessage(record: Parked): string {
  const note = notePath(record.key);
  const chain = record.transcript && existsSync(record.transcript) ? transcriptList(record.transcript) : undefined;
  const head = chain
    ? handoffPrompt(record.log, chain, record.task)
    : [
        "passe handoff.",
        ...(record.task ? [`Read ${record.task} first; it is the original task.`] : []),
        ...logLines(record.log),
        ...doneLines(record.log),
      ].join(" ");
  return `${head} ${note} is the instruction the parked session left for whoever picks it up — start there.${waiting().wokenBecause(record)}`;
}

function samePark(selected: Parked, current: Parked | undefined): current is Parked {
  return !!current && current.mode === "park" && current.cwd === selected.cwd && sameOwner(current, selected) &&
    current.recordId === selected.recordId && current.askedAt === selected.askedAt && current.parkedAt === selected.parkedAt;
}

async function withWakeLock(key: string, work: () => Promise<Result>): Promise<Result> {
  let release: (() => void) | undefined;
  try {
    release = lockFolder(parkedDir(), `${key}.wake.lock`, "a wake");
    return await work();
  } catch (e) {
    return { ok: false, why: e instanceof Error ? e.message : String(e) };
  } finally { release?.(); }
}

export async function unpark(record: Parked, choice: ModelPick, launch = openSession): Promise<Result> {
  if (!existsSync(record.cwd)) {
    return { ok: false, why: `${record.cwd} is not there any more, so there is nothing to open it in.` };
  }
  return withWakeLock(record.key, async () => {
    const current = read(record.key);
    if (!samePark(record, current)) return { ok: false, why: "That session is no longer available to wake." };
    return launchWake(current, choice, launch);
  });
}

export async function retryWake(id: string, pane: string, io: Runtime = runtime): Promise<Result> {
  const failed = readRecord(id);
  if (!failed?.run.wake || failed.run.pane !== pane) return { ok: false, why: "No matching wake to retry." };
  const cwd = failed.run.worktree;
  return withWakeLock(keyOf(cwd), async () => {
    const check = () => {
      const records = recordsAt(cwd);
      const record = readRecord(id);
      const attempt = record && wakeAttempt(record, records);
      if (!attempt || attempt.pane !== pane || attempt.park.cwd !== cwd) throw new Error("The wake or its saved note changed. Nothing was retried.");
      const { park, choice } = attempt;
      const task = park.log ? idOf(park.log) : undefined;
      if (task !== failed.task || (task && (claimed(cwd) ?? roundFor(cwd)) !== task)) throw new Error("The original task no longer owns this worktree.");
      if (!modelPick(choice) || harnessOf(choice) !== failed.agent || modelFor(choice.model).spec !== failed.model || choice.effort !== failed.effort) {
        throw new Error("The original wake model and effort are no longer available.");
      }
      return attempt;
    };
    const { park, choice, address } = check();
    if (io.validate(cwd) !== cwd || onMachine(cwd)?.machine !== failed.run.machine || io.backend() !== backendOf(pane)) {
      throw new Error("The original worktree, machine or session host changed.");
    }
    if (io.sessions().some(session => taskOf(session.cwd) === cwd)) throw new Error("Another session occupies this worktree.");
    const round = failed.task && roundDir(failed.task);
    let release: (() => void) | undefined;
    try {
      let run: Run | undefined;
      if (round && readWorkflow(round)) {
        release = lockWorkflow(round);
        run = readWorkflow(round);
        if (!run || run.pending || run.retiring || !matches({ ...park, address }, run.owner) ||
            !(run.status === "parked" || run.status === "running" || (run.status === "blocked" && run.orphaned))) {
          throw new Error("The workflow is no longer waiting for this session.");
        }
      }
      const state = confirmLaunchFailure(pane);
      check();
      const ended = endUnstartedLaunch(failed, state, hostDetail(state));
      if (!ended.ok) return ended;
      return await launchWake(park, choice, request => openSession(request, io), run);
    } finally { release?.(); }
  });
}

async function launchWake(record: Parked, choice: ModelPick, launch: typeof openSession, workflow?: Run): Promise<Result> {
  let message: string;
  try {
    message = wakeMessage(record);
    const id = record.log ? idOf(record.log) : undefined;
    if (id) {
      rememberSession(id, { ...record, startedAt: record.askedAt }, record.transcript);
      endSession(id, record, record.parkedAt ?? record.askedAt);
    }
  }
  catch (e) { return { ok: false, why: `${record.worktree} could not be woken: ${e instanceof Error ? e.message : String(e)}` }; }
  const fingerprint = wakeFingerprint(record);
  const result = await launch({
    cwd: record.cwd,
    requireNew: true,
    ...(fingerprint ? { wake: { key: record.key, source: record.recordId, fingerprint, choice } } : {}),
    agent: harnessOf(choice),
    log: record.log,
    previous: { agent: record.agent, sessionId: record.sessionId },
    message,
    flags: pickFlags(choice),
  });
  if (!result.ok) return result;
  if (!samePark(record, read(record.key))) return { ok: false, why: "A new session started, but the parking record changed and was kept." };
  if (workflow) adopt(workflow, result.session);
  forget(record.key);
  return { ok: true, note: `${record.worktree} is back.${workflow ? "" : workflowHandedTo(record, result.session)}` };
}

export function wakeAsParked(record: Parked, launch?: typeof openSession): Promise<Result> {
  return unpark(record, parkedPick(record), launch);
}

export function workflowHandedTo(from: Owner, to: Session): string {
  try {
    handOver(from, to);
    return "";
  } catch (e) {
    return ` Its workflow still names the session that stopped: ${e instanceof Error ? e.message : String(e)}`;
  }
}

export function parkedRows(): Parked[] {
  return parked();
}

export function transcriptOr(session: Session): string | undefined {
  try { return transcriptOf(session); } catch { return undefined; }
}

export function logOr(session: Session): string | undefined {
  const task = taskOf(session.cwd);
  if (linked(task)) {
    try { return logFor(task); } catch { return undefined; }
  }
  const id = claimed(task) ?? roundFor(task);
  return id ? logDir(id) : undefined;
}

export function taskOr(session: Session): string | undefined {
  const round = taskIdFor(session);
  if (!round) return undefined;
  const accepted = requestOf(round);
  return existsSync(accepted) ? accepted : undefined;
}
