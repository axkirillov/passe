import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { atomic } from "./atomic.ts";
import { archivedDir } from "./paths.ts";
import { lockFolder } from "./folder-lock.ts";
import { queueCompletion } from "./completion.ts";

import { slug, taskOf } from "./about.ts";
import { harnessOf } from "./agent.ts";
import { verifySnapshot, capture, captureFromTip, dropBranch, rebuild, rebuiltAt, unpin, type Rebuilt } from "./archive-git.ts";
import { recoverCheckout, checkoutGone, restoreCheckout, retainCheckout, trashCheckout } from "./archive-checkout.ts";
import { clearRemoved, whyCheckoutStays, type Dispose } from "./archive-expiry.ts";
import { allWithoutNotes, binDays, checkoutsOlderThan, expired, forget as forgetArchived, forgetRecord, reserveKey, pendingPath, keepingOf, keep, markRebuilt, notePath as archivedNote, read as readArchived, rewrite, type Archived } from "./archived.ts";
import { heldByRequest } from "./border.ts";
import { binary, runGit } from "./git.ts";
import { announceWorktree } from "./worktree-hooks.ts";
import type { Session } from "./line.ts";
import { openingMessage } from "./handoff-context.ts";
import { openSession, type Result } from "./lifecycle.ts";
import { pickFlags, type ModelPick } from "./models.ts";
import { idOf } from "./log.ts";
import { endSession, memberships, rememberSession } from "./task-history.ts";
import { parkedOf, chased, forget as forgetRequest, keyOf, noted, noteText, pendingRequest, read as readRequest, sameOwner, unask, waiting, type EndsTask, type Parked, type Stalled } from "./parked.ts";
import { askingFor, logOr, running, transcriptOr, workflowHandedTo } from "./parking.ts";
import type { Places } from "./repo-places.ts";
import { closeAnswered, closeHeldBack } from "./close-retry.ts";
import { closeNoted, closeSession, isWorktree, removeTree, type CloseNoted } from "./teardown.ts";
import { landed, sizeOf, type SendLater, type Sent } from "./send.ts";
import { abandonStep, beginStep, currentStop, discardStop, finishStep, noteStep, pendingProcessAlive, requestStop, type HostFacts } from "./record-steps.ts";
import { advanceLeaving } from "./session-record.ts";
import { launcher } from "./launch-record.ts";
import { leaveLines } from "./handoff-plugins.ts";

export function archiveMessage(binned = false): string {
  return [
    binned
      ? `This session is being put in the bin for ${binDays} days: its worktree is taken away as soon as you are done; if it is restored within that time, the work comes back in a fresh tree.`
      : "This session is being archived: its worktree is taken away as soon as you are done, and the work comes back in a fresh tree when it is restored.",
    ...leaveLines(),
    "Write a note to a markdown file outside the worktree: the instruction for whoever opens this work next — what you were in the middle of, what the next step is, and anything left loose.",
    "Then run `passe archive --message <file.md>` as your last action and do nothing after it: passe closes this session once it has run, and the note is what the next session is handed.",
    "Do not ask for input. Do not reply.",
  ].join(" ");
}

type BeforeEnd = () => Promise<void>;

async function claimEnd(session: Session, intent: "archive" | "close", beforeEnd?: BeforeEnd, closed = false) {
  const begun = beginStep(session, intent, { recordId: session.recordId, cause: `${intent} asked`, ...(beforeEnd && { fromRun: session }), ...(closed && { step: "closed" as const }) });
  if (begun.ok && beforeEnd) {
    try { await beforeEnd(); }
    catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      abandonStep(session, why, {}, [intent]);
      return { ok: false as const, why };
    }
  }
  return begun;
}

export async function archive(session: Session, send: SendLater, binned = false, beforeEnd?: BeforeEnd, endsTask?: EndsTask): Promise<Result> {
  const verb = binned ? "closed" : "archived";
  if (!session.address) return { ok: false, why: `${session.worktree} has no pane — nothing was ${verb}.` };
  if (heldByRequest(session)) {
    return { ok: false, why: `${session.worktree} has an unanswered request; ${binned ? "closing" : "archiving"} is held until you answer it.` };
  }
  const asking = askingFor(session);
  if (!asking.ok) return asking;
  const intent = binned ? "close" : "archive";
  const begun = await claimEnd(session, intent, beforeEnd);
  if (!begun.ok) return { ok: false, why: `${session.worktree} was not asked to ${intent}: ${begun.why}` };
  const transcript = asking.record.transcript;
  if (endsTask) endsTask.completionId ??= randomUUID();
  const request = requestStop({
    ...asking.record, mode: "archive", ...(binned ? { binned: true } : {}), ...(endsTask ? { endsTask } : {}),
    ...(transcript ? { transcriptFrom: sizeOf(transcript) } : {}),
  }, begun);
  const sent: Sent = await send(session, archiveMessage(binned)).catch(error => ({ ok: false as const, why: String(error) }));
  if (!sent.ok) {
    if (sent.uncertain) return { ok: false, uncertain: true, why: `${sent.why} The ${intent} request is still waiting for its handoff note.` };
    discardStop(request, `the ${intent} message was not sent: ${sent.why}`);
    return { ok: false, why: `${session.worktree} was not asked to ${binned ? "close" : "archive"}: ${sent.why}` };
  }
  return {
    ok: true,
    awaitsNote: true,
    note: binned
      ? `${session.worktree} is writing its handoff, then it goes to the bin for ${binDays} days.`
      : `${session.worktree} is writing its handoff, then its worktree goes.`,
    quiet: true,
  };
}

export const endChaseMs = 60_000;

export type Chase = { worktree: string; resent?: true; stalled?: Stalled; why?: string };

function quiet(session: Session): boolean {
  return session.status === "idle" && !session.backgroundJob && !session.request;
}

function markStalled(one: Parked, stalled: Stalled | null): void {
  if (!one.recordId) return;
  try {
    advanceLeaving(one.recordId, "asked", { cause: stalled ? `end request ${stalled}` : "end request asked again", by: launcher() }, { detail: { stalled }, request: one });
  } catch {}
}

function arrived(one: Parked): boolean {
  return !!one.transcript && landed(one.transcript, one.transcriptFrom ?? 0, archiveMessage(one.binned));
}

async function resend(one: Parked, live: Session, send: SendLater, now: number): Promise<Sent> {
  const sent: Sent = await send(live, archiveMessage(one.binned)).catch(error => ({ ok: false as const, why: String(error) }));
  if (sent.ok || sent.uncertain) {
    chased(one, { resentAt: now });
    markStalled(one, null);
  }
  return sent;
}

const chasing = new Set<string>();

export async function chaseEnds({ sessions, send, now = Date.now, hostFacts }: { sessions: Session[]; send: SendLater; now?: () => number; hostFacts?: HostFacts }): Promise<Chase[]> {
  const out: Chase[] = [];
  for (const one of waiting("archive")) {
    if (one.notedAt !== undefined || one.stalled || settling.has(one.key) || chasing.has(one.key)) continue;
    chasing.add(one.key);
    try {
      out.push(...await chaseOne(one, sessions, send, now, hostFacts));
    } finally {
      chasing.delete(one.key);
    }
  }
  return out;
}

async function chaseOne(one: Parked, sessions: Session[], send: SendLater, now: () => number, hostFacts?: HostFacts): Promise<Chase[]> {
  const live = sessions.find(s => sameOwner(s, one));
  if (!live?.address || !quiet(live)) return [];
  const at = now();
  if (at - Math.max(live.statusUpdatedAt ?? 0, one.askedAt, one.resentAt ?? 0) < endChaseMs) return [];
  if (!currentStop(one, sessions, hostFacts)) return [];
  const out: Chase[] = [];
  const reached = arrived(one);
  if (!reached && one.resentAt === undefined) {
    const sent = await resend(one, live, send, at);
    if (sent.ok || sent.uncertain) return [{ worktree: one.worktree, resent: true }];
    out.push({ worktree: one.worktree, why: sent.why });
  }
  const stalled: Stalled = reached ? "ignored" : "missing";
  chased(one, { stalled });
  markStalled(one, stalled);
  return [...out, { worktree: one.worktree, stalled }];
}

export async function askToEndAgain(session: Session, send: SendLater, now = Date.now()): Promise<Result> {
  const one = readRequest(keyOf(session.cwd));
  if (!one || one.mode !== "archive" || one.parkedAt !== undefined || one.notedAt !== undefined || !sameOwner(one, session)) {
    return { ok: false, why: `${session.worktree} has no archive request waiting for its note.` };
  }
  if (!session.address) return { ok: false, why: `${session.worktree} has no pane — nothing was sent.` };
  const sent = await resend(one, session, send, now);
  if (!sent.ok) return { ok: false, why: `${session.worktree} was not asked again: ${sent.why}` };
  return { ok: true, note: `${session.worktree} was asked again to write its handoff.` };
}

export function archiveCaller(session: Session, note: string): Result {
  if (!note.trim()) return { ok: false, why: "the note for the next session is empty." };
  const key = keyOf(session.cwd);
  const pending = readRequest(key);
  const asked = pending && pending.parkedAt === undefined && sameOwner(pending, session) ? pending : undefined;
  if (asked?.mode === "park") {
    return { ok: false, why: `${session.worktree} is being parked; run passe park --message <file.md> instead.` };
  }
  const asking = asked ? undefined : askingFor(session);
  if (asking && !asking.ok) return asking;
  const step = noteStep(session, asked?.binned ? "close" : "archive", "passe archive ran", asked);
  if (!step.ok) return step;
  if (asking) requestStop({ ...asking.record, mode: "archive" }, step);
  const record = noted(key, note);
  if (!record) return { ok: false, why: `${session.worktree} lost its archive record; run this again.` };
  if (record.binned) return { ok: true, note: `${session.worktree} is being put in the bin. Passe closes this session and takes the worktree away now; stop here.` };
  return { ok: true, note: `${session.worktree} is being archived. Passe closes this session and takes the worktree away now; stop here.` };
}

export type Settling = {
  sessions: Session[];
  close?: CloseNoted;
  alive?: (pid: number) => boolean;
  now?: () => number;
  current?: () => boolean;
  places?: Places;
  finished?: (request: Parked, ended: boolean, result: Result) => void;
  hostFacts?: HostFacts;
};

const settling = new Set<string>();

export async function settleArchiving({
  sessions,
  close = closeNoted,
  alive = running,
  now = Date.now,
  current = () => true,
  places,
  finished,
  hostFacts,
}: Settling): Promise<Result[]> {
  const out: Result[] = [];
  if (!current()) return out;
  resumeArchives(out, finished);
  for (const one of waiting("archive")) {
    if (!current()) break;
    if (settling.has(one.key) || !currentStop(one, sessions, hostFacts)) continue;
    const settled = await settleOne(one, sessions, close, alive, now, places, hostFacts);
    if (!settled) continue;
    out.push(settled.result);
    if (settled.ended !== undefined) finished?.(settled.request, settled.ended, settled.result);
  }
  return out;
}

async function settleOne(
  one: Parked,
  sessions: Session[],
  close: NonNullable<Settling["close"]>,
  alive: NonNullable<Settling["alive"]>,
  now: NonNullable<Settling["now"]>,
  places?: Places,
  hostFacts?: HostFacts,
): Promise<{ request: Parked; result: Result; ended?: boolean } | undefined> {
  const still = pendingRequest(one);
  if (!still) return undefined;
  const live = sessions.find(s => sameOwner(s, one));
  if (still.notedAt === undefined) {
    if (live || pendingProcessAlive(one, alive, hostFacts)) return undefined;
    unask(one);
    return { request: still, ended: false, result: { ok: false, why: `${one.worktree} ended before it ran passe archive; it was not ${still.binned ? "closed" : "archived"}.` } };
  }

  if (live && closeHeldBack(one, now())) return undefined;
  let ended: boolean | undefined;
  let facts = hostFacts;
  settling.add(one.key);
  const result = await takeAway(still, now, {
    ...(live ? {
      close: async () => {
        const done = await close(live, one);
        closeAnswered(one, done.ok, now());
        if (one.recordId && done.exit) facts = { ...hostFacts, [one.recordId]: done.exit };
        return done;
      },
    } : {}),
    asked: () => pendingRequest(one) !== undefined,
    endHistory: true,
    ...(still.binned ? { binned: true as const } : {}),
    note: noteText(one.key) ?? "",
    current: () => currentStop(one, sessions),
    abandon: () => {
      ended = false;
      discardStop(one, "the worktree could not be archived");
    },
    kept: () => {
      ended = true;
      finishStep(one, "archived", still.binned ? "put in the bin" : "archived", {}, facts);
      unask(one);
    },
    closedWithoutArchive: () => {
      queueCompletion(still.endsTask, now());
      ended = true;
      finishStep(one, "ended", "closed without archive; worktree and repository were gone", {}, facts);
      unask(one);
    },
  }, places).finally(() => settling.delete(one.key));
  return { request: still, result, ...(ended !== undefined ? { ended } : {}) };
}

export async function archiveParked(record: Parked, now: () => number = Date.now, places?: Places): Promise<Result> {
  if (record.mode !== "park" || record.parkedAt === undefined) return { ok: false, why: `${record.worktree} is not parked.` };
  if (settling.has(record.key)) return { ok: true, note: `${record.worktree} is already being archived.` };
  settling.add(record.key);
  try {
    return await takeAway(record, now, {
      endHistory: false,
      note: noteText(record.key) ?? "",
      abandon: () => {},
      kept: () => forgetRequest(record.key),
    }, places);
  } finally {
    settling.delete(record.key);
  }
}

type Ending = {
  current?: () => boolean;
  asked?: () => boolean;
  close?: () => Promise<{ ok: boolean; why?: string }>;
  endHistory: boolean;
  note?: string;
  binned?: true;
  abandon: () => void;
  kept: () => void;
  closedWithoutArchive?: () => void;
};

function archiveLock(one: Parked) {
  mkdirSync(archivedDir(), { recursive: true });
  return lockFolder(archivedDir(), keyOf(one.cwd) + ".lock", "Archiving this worktree");
}

function resumeArchives(out: Result[], finished: Settling["finished"]) {
  if (!existsSync(archivedDir())) return;
  for (const name of readdirSync(archivedDir())) {
    if (!name.endsWith(".pending")) continue;
    const key = name.slice(0, -8);
    const file = pendingPath(key);
    let text;
    try { text = readFileSync(file, "utf8"); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") continue; throw error; }
    if (!text) continue;
    const pending = JSON.parse(text);
    const saved = keepingOf(pending.saved);
    const one = parkedOf(pending.request);
    if (!saved || saved.key !== key || !one || (one.key !== keyOf(one.cwd) && one.key !== slug(one.cwd)) || one.cwd !== saved.cwd) throw new Error("Invalid pending archive " + key);
    if (settling.has(one.key)) continue;
    const release = archiveLock(one);
    try {
      if (!existsSync(file)) continue;
      const published = readArchived(key);
      if (published && (published.cwd !== saved.cwd || published.head !== saved.head || published.archivedAt !== saved.archivedAt)) {
        throw new Error("The existing archive differs from the pending archive " + key);
      }
      const original = !published && !saved.fromTip && (saved.admin
        ? recoverCheckout({ ...saved, admin: saved.admin }) === "original"
        : existsSync(saved.cwd));
      if (original) {
        if (!saved.admin) keep(saved, pending.note);
        const why = one.worktree + " was left in place after an interrupted archive. Check the checkout before archiving again.";
        discardStop(one, why);
        out.push({ ok: false, why });
        finished?.(one, false, { ok: false, why });
      } else {
        if (!published) keep(saved, pending.note);
        if (one.mode === "archive") {
          queueCompletion(one.endsTask, saved.archivedAt, key);
          if (pendingRequest(one)) {
            finishStep(one, "archived", "recovered archive");
            unask(one);
          }
        } else {
          const parked = readRequest(one.key);
          if (parked && parked.askedAt === one.askedAt && sameOwner(parked, one)) forgetRequest(one.key);
        }
        const result = { ok: true as const, note: "Recovered archive for " + one.worktree };
        out.push(result);
        finished?.(one, true, result);
      }
      rmSync(file);
    } finally { release(); }
  }
}

async function takeAway(one: Parked, now: () => number, ending: Ending, places?: Places): Promise<Result> {
  const release = archiveLock(one);
  try {
    const current = readRequest(one.key);
    if (!current || !sameOwner(current, one) || current.askedAt !== one.askedAt || current.mode !== one.mode) {
      return { ok: false, why: "The archive request changed before capture." };
    }
    const key = reserveKey(slug(taskOf(one.cwd)));
    try {
      return await takeReserved(one, key, now, ending, places);
    } finally {
      if (statSync(pendingPath(key), { throwIfNoEntry: false })?.size === 0) rmSync(pendingPath(key));
    }
  } finally { release(); }
}

async function takeReserved(one: Parked, key: string, now: () => number, ending: Ending, places?: Places): Promise<Result> {
  const verb = ending.binned ? "closed" : "archived";
  const missing = !existsSync(one.cwd);
  const held = missing ? await captureFromTip(one.cwd, key, places) : await capture(one.cwd, key);
  if (ending.current && !ending.current()) {
    if (held.ok) await unpin(held.state.main, [held.state.headRef, held.state.stashRef], held.state);
    return { ok: false, why: `${one.worktree} was not ${verb}: the request changed during capture.` };
  }
  if (!held.ok) {
    if (missing && ending.closedWithoutArchive) {
      if (ending.close) {
        const done = await ending.close();
        if (!done.ok) {
          return {
            ok: false,
            why: `${one.worktree} wrote its handoff but would not close: ${done.why ?? "unknown"}`,
          };
        }
      }
      const taskId = one.log ? idOf(one.log) : undefined;
      let historyError: string | undefined;
      try { if (ending.endHistory && taskId) endSession(taskId, one, now()); }
      catch (e) { historyError = e instanceof Error ? e.message : String(e); }
      ending.closedWithoutArchive();
      if (historyError) return { ok: false, why: `Closed ${one.worktree}, but task history could not be updated: ${historyError}` };
      return {
        ok: true,
        note: `Closed ${one.worktree}; its worktree was already gone and its repository could not be found, so nothing was archived.`,
        left: true,
      };
    }
    ending.abandon();
    return { ok: false, why: `${one.worktree} was not ${verb}: ${held.why}` };
  }

  if (ending.close) {
    const done = await ending.close();
    if (!done.ok) {
      await unpin(held.state.main, [held.state.headRef, held.state.stashRef], held.state);
      return {
        ok: false,
        why: `${one.worktree} wrote its handoff but would not close: ${done.why ?? "unknown"}`,
      };
    }
    if (ending.asked && !ending.asked()) {
      await unpin(held.state.main, [held.state.headRef, held.state.stashRef], held.state);
      return { ok: false, why: `${one.worktree} closed, but its request changed; its worktree was kept.` };
    }
  }

  const taskId = one.log ? idOf(one.log) : undefined;
  let historyError: string | undefined;
  try { if (ending.endHistory && taskId) endSession(taskId, one, now()); }
  catch (e) { historyError = e instanceof Error ? e.message : String(e); }

  if (held.state.fromTip && taskId) {
    const member = memberships(taskId).sessions.find(s => s.agent === one.agent && s.sessionId === one.sessionId);
    held.state.branch = member?.branches?.[one.cwd] ?? held.state.branch;
  }
  const saved = {
    key,
    cwd: one.cwd,
    ...(held.state.admin ? { admin: held.state.admin } : {}),
    agent: one.agent,
    worktree: one.worktree,
    ...(one.repo ? { repo: one.repo } : {}),
    main: held.state.main,
    sessionId: one.sessionId,
    ...(one.transcript ? { transcript: one.transcript } : {}),
    ...(one.log ? { log: one.log } : {}),
    ...(one.task ? { task: one.task } : {}),
    ...(held.state.branch ? { branch: held.state.branch } : {}),
    head: held.state.head,
    headRef: held.state.headRef,
    ...(held.state.stash ? { stash: held.state.stash } : {}),
    ...(held.state.stashRef ? { stashRef: held.state.stashRef } : {}),
    archivedAt: now(),
    ...(ending.binned ? { binned: true as const } : {}),
    ...(held.state.fromTip ? { fromTip: true as const } : {}),
  };
  if (one.endsTask) one.endsTask.completionId ??= randomUUID();
  atomic(pendingPath(key), JSON.stringify({ saved, request: one, note: ending.note }), true);
  const save = () => keep(saved, ending.note);
  let left: string | undefined;
  if (!missing && !held.state.admin) {
    const torn = await removeTree(one.cwd, undefined, async () => {
      const why = await verifySnapshot(one.cwd, key, held.state);
      if (why) return why;
      const active = readRequest(one.key);
      if (!active || !sameOwner(active, one) || active.askedAt !== one.askedAt || active.mode !== one.mode) {
        return "The archive request changed during shutdown. The checkout was kept.";
      }
    }, true, false);
    if (!torn.ok) {
      if (!existsSync(one.cwd)) throw new Error(torn.why);
      rmSync(pendingPath(key));
      await unpin(held.state.main, [held.state.headRef, held.state.stashRef], held.state);
      ending.abandon();
      return {
        ok: false,
        why: ending.close
          ? `${one.worktree} was closed but its worktree would not go: ${torn.why}`
          : `${one.worktree} was not ${verb}: its worktree would not go: ${torn.why}`,
      };
    }
    left = await dropBranch(held.state.main, held.state.branch, held.state.head);
  }

  if (held.state.admin) {
    try { retainCheckout({ cwd: one.cwd, main: held.state.main, key, admin: held.state.admin }, save); }
    catch (error) {
      if (!existsSync(one.cwd)) throw error;
      rmSync(pendingPath(key));
      await unpin(held.state.main, [held.state.headRef], held.state);
      ending.abandon();
      return { ok: false, why: `${one.worktree} was not ${verb}: ${error instanceof Error ? error.message : error}` };
    }
  } else save();
  queueCompletion(one.endsTask, saved.archivedAt, key);
  ending.kept();
  rmSync(pendingPath(key));
  if (historyError) return { ok: false, why: `${one.worktree} is ${verb}, but task history could not be updated: ${historyError}` };
  if (ending.binned) {
    return left
      ? { ok: true, note: `Closed ${one.worktree} — in the bin for ${binDays} days, but ${left}`, left: true }
      : { ok: true, note: `Closed ${one.worktree} — in the bin for ${binDays} days.`, quiet: true };
  }
  if (held.state.admin) return { ok: true, note: `${one.worktree} is archived. Its original path is free; its checkout, branch and submodule work are kept together.`, quiet: true };
  if (missing) {
    return { ok: true, note: `${one.worktree} is archived; its worktree was already gone.`, quiet: true };
  }
  return left
    ? { ok: true, note: `${one.worktree} is archived; its worktree is gone, but ${left}`, left: true }
    : { ok: true, note: `${one.worktree} is archived; its worktree and its branch are gone.`, quiet: true };
}

export type Closing = {
  beforeEnd?: BeforeEnd;
  endsTask?: EndsTask;
  end?: (session: Session) => { ok: boolean; why?: string };
  now?: () => number;
};

export async function close(session: Session, send: SendLater, { end = closeSession, now = Date.now, beforeEnd, endsTask }: Closing = {}): Promise<Result> {
  if (!(await isWorktree(session.cwd))) {
    const begun = await claimEnd(session, "close", beforeEnd, true);
    if (!begun.ok) return { ok: false, why: `${session.worktree} was not closed: ${begun.why}` };
    const log = logOr(session);
    const taskId = log ? idOf(log) : undefined;
    const done = end(session);
    if (!done.ok) {
      abandonStep(session, done.why ?? "it would not close", {}, ["close"]);
      return { ok: false, why: done.why ?? `${session.worktree} would not close.` };
    }
    queueCompletion(endsTask, now());
    if (taskId) {
      try {
        rememberSession(taskId, session, transcriptOr(session));
        endSession(taskId, session, now());
      } catch {}
    }
    return { ok: true, note: `Closed ${session.worktree}.`, quiet: true };
  }
  return archive(session, send, true, beforeEnd, endsTask);
}

const changingArchives = new Set<string>();

export async function discardArchive(record: Archived, trash?: Dispose): Promise<void> {
  if (changingArchives.has(record.key)) throw new Error("This archive is already being restored or forgotten.");
  changingArchives.add(record.key);
  try {
    if (record.admin && !record.rebuilt) {
      if (!trash) throw new Error("Trash is unavailable; the archived checkout was kept.");
      await trashCheckout({ ...record, admin: record.admin }, trash);
    }
    await unpin(record.main, [record.headRef, record.stashRef], record);
    forgetArchived(record.key);
  } finally { changingArchives.delete(record.key); }
}

export type Swept = { gone: string[]; failed: string[] };

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function emptyBin(now: number = Date.now(), trash?: Dispose): Promise<Swept> {
  const swept: Swept = { gone: [], failed: [] };
  for (const { key } of expired(now)) {
    const record = readArchived(key);
    if (!record?.binned || changingArchives.has(key)) continue;
    try {
      await discardArchive(record, trash);
      swept.gone.push(record.worktree);
    } catch (error) { swept.failed.push(`${record.worktree}: ${reason(error)}`); }
  }
  return swept;
}

export async function expireCheckouts(days: number, dispose: Dispose, now: number = Date.now()): Promise<Swept> {
  const swept: Swept = { gone: [], failed: [] };
  for (const { key } of checkoutsOlderThan(days, now)) {
    if (changingArchives.has(key)) continue;
    changingArchives.add(key);
    try {
      const record = readArchived(key);
      if (!record?.admin || record.binned || record.rebuilt) continue;
      const checkout = { ...record, admin: record.admin };
      if (await whyCheckoutStays(checkout)) continue;
      const { note: _note, ...kept } = record;
      const { admin: _admin, ...light } = kept;
      rewrite({ ...light, checkoutExpiredAt: now });
      try { await trashCheckout(checkout, dispose); }
      catch (error) {
        if (!checkoutGone(checkout)) rewrite(kept);
        throw error;
      }
      swept.gone.push(record.worktree);
    } catch (error) { swept.failed.push(`${key}: ${reason(error)}`); }
    finally { changingArchives.delete(key); }
  }
  return swept;
}

export async function clearLeftovers(): Promise<void> {
  await clearRemoved(new Set(allWithoutNotes().map(record => record.main)));
}

export function wakeMessage(record: Archived, applied: string): string {
  const transcript = record.transcript && existsSync(record.transcript) ? record.transcript : undefined;
  const head = openingMessage({ kind: "reopen", log: record.log, task: record.task, transcript });
  if (record.binned) {
    return [head, [`This worktree was closed into the bin and has just been restored. ${applied}`, ...(record.note === undefined ? [] : [handoffLine(record.key)])].join(" ")].filter(Boolean).join("\n\n");
  }
  return [head, [`This worktree was archived and has just been restored. ${applied}`, handoffLine(record.key)].join(" ")].filter(Boolean).join("\n\n");
}

function handoffLine(key: string): string {
  return `${archivedNote(key)} is the instruction the session left for whoever picks it up — start there.`;
}

export function saidAboutStash(record: Archived, applied: string): string {
  if (record.admin) return "Its original checkout is back, including the index and local work inside submodules.";
  if (record.checkoutExpiredAt !== undefined) return "Its saved checkout had expired, so this is a fresh tree at the commit it was archived at. Files that Git ignores, such as installed dependencies and local keys, are gone.";
  if (record.fromTip) return "Its worktree had already been removed, so this is a fresh tree from the default branch.";
  if (applied === "none") return "It had no uncommitted work, so the tree is exactly the commit it was archived at.";
  if (applied === "clean") return "Its uncommitted work, tracked and untracked, is back in the tree.";
  if (applied === "conflicted") {
    return `Its uncommitted work conflicted while being restored — resolve the conflicts before anything else. The saved changes are still at \`${record.stashRef}\`, and \`git stash apply ${record.stashRef}\` replays them.`;
  }
  return `Not all of its uncommitted work came back. The saved changes are still at \`${record.stashRef}\`, and \`git stash apply ${record.stashRef}\` replays them.`;
}

export async function unarchive(record: Archived, choice: ModelPick, launch = openSession): Promise<Result> {
  if (changingArchives.has(record.key)) return { ok: false, why: "This archive is already being restored or forgotten." };
  changingArchives.add(record.key);
  try { return await restoreArchived(record, choice, launch); }
  finally { changingArchives.delete(record.key); }
}

async function restoreArchived(record: Archived, choice: ModelPick, launch: typeof openSession): Promise<Result> {
  const back = await placed(record);
  if (!back.ok) return back;

  const clean = back.applied === "none" || back.applied === "clean";
  const said = saidAboutStash(record, back.applied);

  let message: string;
  try {
    message = wakeMessage(record, said);
    const id = record.log ? idOf(record.log) : undefined;
    if (id) {
      rememberSession(id, { ...record, startedAt: record.archivedAt }, record.transcript);
      endSession(id, record, record.archivedAt);
    }
  }
  catch (e) { return { ok: false, why: `${record.worktree} could not be woken: ${e instanceof Error ? e.message : String(e)}` }; }

  const result = await launch({
    cwd: record.cwd,
    agent: harnessOf(choice),
    ...(record.log ? { log: record.log } : {}),
    previous: { agent: record.agent, sessionId: record.sessionId },
    message,
    flags: pickFlags(choice),
  });
  if (!result.ok) return result;
  const handed = workflowHandedTo(record, result.session);

  await unpin(record.main, clean ? [record.headRef, record.stashRef] : [record.headRef], record);
  if (clean) forgetRecord(record.key);
  else markRebuilt(record.key, undefined);
  return {
    ok: true,
    note: clean
      ? `${record.worktree} is back, and ${lower(said)}${handed}`
      : `${record.worktree} is back, but ${lower(said)}${handed}`,
  };
}

async function placed(record: Archived): Promise<Rebuilt> {
  if (record.rebuilt && (await rebuiltAt(record.cwd, record.main))) return { ok: true, branch: "kept", applied: record.rebuilt };
  if (record.admin) {
    const git = binary();
    const head = git ? await runGit(git, record.main, ["rev-parse", "--verify", record.branch ? `refs/heads/${record.branch}^{commit}` : `${record.head}^{commit}`]) : undefined;
    if (!head?.ok || head.out.trim() !== record.head) return { ok: false, why: "The archived commit or branch changed. The complete checkout was left in its archive." };
    try { restoreCheckout({ ...record, admin: record.admin }); }
    catch (error) { return { ok: false, why: error instanceof Error ? error.message : String(error) }; }
    markRebuilt(record.key, "clean");
    announceWorktree({ worktree: record.cwd, main: record.main, how: "restored" });
    return { ok: true, branch: record.branch ? "kept" : "detached", applied: "clean" };
  }
  const back = await rebuild(record);
  if (back.ok) markRebuilt(record.key, back.applied);
  return back;
}

function lower(said: string): string {
  return said.charAt(0).toLowerCase() + said.slice(1);
}
