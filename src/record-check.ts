import { existsSync } from "node:fs";
import { uptime } from "node:os";
import type { Worker } from "node:worker_threads";

import type { Line, Processes, Session } from "./line.ts";
import { workerRequests } from "./worker-requests.ts";
import { listed, type Reading as PaneReading } from "./panes.ts";
import { hostDetail, hostUnconfirmed, isHost } from "./session-host.ts";
import { isProvisionalSessionId } from "./journal.ts";
import {
  allRecords, changeState, createRecord, current, isHandedOffProcess, observeGuestBoot, readReport, recordOfHarness, recoverInterruptedEnd, settleHostExit, startTimeSlackMs, updateRecord,
  steps, type Difference, type Entry, type Leaving, type Report, type SessionRecord, type Step,
} from "./session-record.ts";

export const checkEveryMs = 10_000;
export const reportWithinMs = 60_000;
const launchGraceMs = 5_000;
const watchingSince = Date.now();

export const wentDown = "the machine went down";
export const endedUnwatched = "it ended while passe was not running";
export const processGone = "process-gone";

export function bootedAt(now = Date.now(), up = uptime()): number {
  return now - up * 1000;
}

export type Machine = { line: Line; processes: Processes; panes: PaneReading };

export type CheckIo = {
  records: () => SessionRecord[];
  report: (id: string) => Report | undefined;
  exists: (path: string) => boolean;
  bootedAt: (now: number) => number;
  watchingSince: number;
};

export const realCheckIo: CheckIo = { records: allRecords, report: readReport, exists: existsSync, bootedAt: (now) => bootedAt(now), watchingSince };

type Found = Partial<Record<Difference, Record<string, unknown>>>;

function recordSnapshot({ line, processes, panes }: Machine) {
  const { sessions, expos, hostFacts, readProblem } = line;
  return {
    line: { sessions, expos, hostFacts, readProblem },
    processes: { pids: new Set(processes.args.keys()), startedAt: processes.startedAt, takenAt: processes.takenAt },
    panes: { live: panes.live, knownBackends: panes.knownBackends },
  };
}

type RecordSnapshot = ReturnType<typeof recordSnapshot>;

export function checkRecords(machine: Machine, now = Date.now(), io: CheckIo = realCheckIo): void {
  checkSnapshot(recordSnapshot(machine), now, io);
}

export function checkSnapshot(machine: RecordSnapshot, now: number, io: CheckIo): void {
  const records = io.records();
  const watched = records.filter((record) => current.includes(record.state));
  const scanned = machine.line.readProblem ? undefined : [...machine.line.sessions, ...(machine.line.expos ?? [])].filter((session) => !session.unseen && !session.host);
  for (const record of watched) checkOne(record, machine, scanned, now, io);
  if (scanned) recordUnrecorded(scanned, records, machine, now);
}

function expireStep(record: SessionRecord, now: number): SessionRecord {
  if (record.state !== "leaving" || !record.leaving || record.leaving.deadline > now) return record;
  const { intent, step, deadline } = record.leaving;
  const cause = `step-overdue: the ${intent} did not finish by ${new Date(deadline).toISOString()}`;
  return moved(record, "live", { cause, by: "check", detail: { intent, step } }, now, { reason: cause }) ?? record;
}

function listedTooEarly(record: SessionRecord, { processes }: RecordSnapshot): boolean {
  return processes.takenAt !== undefined && processes.takenAt < record.run.startedAt + launchGraceMs;
}

function processMissing(record: SessionRecord, machine: RecordSnapshot): boolean {
  const { pid } = record.run;
  return pid !== undefined && machine.processes.pids.size > 0 && !machine.processes.pids.has(pid) && !listedTooEarly(record, machine);
}

function settleGone(record: SessionRecord, report: Report | undefined, now: number, io: CheckIo): void {
  const { pid } = record.run;
  if (record.state === "leaving" && record.leaving) {
    const { intent, step } = record.leaving;
    const finish = stepFinish(record.leaving);
    moved(record, finish.to, { cause: finish.cause, by: "check", detail: { pid, intent, step } }, now, finish.to === "lost" ? { reason: finish.cause } : {});
    return;
  }
  const why = whyGone(record, report, now, io);
  moved(record, why.to, { cause: why.cause, by: "check", detail: { pid } }, now, why.to === "lost" ? { reason: why.reason } : {});
}

function checkOne(record: SessionRecord, machine: RecordSnapshot, scanned: readonly Session[] | undefined, now: number, io: CheckIo): void {
  if (isHost(record.run.pane)) {
    const state = machine.line.hostFacts?.[record.id];
    if (!state) return;
    observeGuestBoot(record, state, now);
    if (state.phase === "ended" || state.phase === "launch-error") {
      settleHostExit(record, state, latest => state.phase === "ended" && latest.leaving ? stepFinish(latest.leaving).to : "ended", hostDetail(state), now);
    } else if (state.phase === "ready" && record.state === "starting") {
      const report = io.report(record.id);
      moved(record, "live", { cause: "host confirmed readiness", by: "check" }, now, { run: { ...record.run, pid: state.pid, guestBoot: state.guestBoot }, harnessId: report?.harnessId ?? record.harnessId, transcript: report?.transcript ?? record.transcript });
    } else if (state.phase === "ready" && record.leaving?.step === "asked" && ["park", "schedule", "archive", "close"].includes(record.leaving.intent)) {
      const sameRun = state.pid !== undefined && state.pid === record.run.pid;
      expireStep(sameRun ? recoverInterruptedEnd(record, io.watchingSince, now) : record, now);
    } else if (hostUnconfirmed(state) && !record.run.machine && processMissing(record, machine)) {
      settleGone(record, io.report(record.id), now, io);
    }
    return;
  }
  const report = io.report(record.id);
  let mine = record;
  if (report?.harnessId && !mine.harnessId) mine = patched(mine, { harnessId: report.harnessId, ...(report.transcript ? { transcript: report.transcript } : {}) }, "harness id reported", now) ?? mine;
  if (report && mine.state === "starting") mine = moved(mine, "live", { cause: "reported", by: "check", detail: { event: report.event ?? null } }, now) ?? mine;

  const inScan = scanned?.find((session) => mine.harnessId !== undefined && session.sessionId === mine.harnessId)
    ?? scanned?.find((session) => mine.run.pid !== undefined && session.pid === mine.run.pid && session.agent === mine.agent);
  const askedProcesses = machine.processes.pids.size > 0;
  if (inScan && mine.run.pid === undefined) {
    mine = patched(mine, { run: { ...mine.run, pid: inScan.pid, ...(!mine.run.pane && inScan.address ? { pane: inScan.address } : {}) } }, "pid found by scan", now, { pid: inScan.pid }) ?? mine;
  }
  const pid = mine.run.pid;
  const listedBeforeLaunchSettled = listedTooEarly(mine, machine);

  if (askedProcesses && pid !== undefined && !inScan && !listedBeforeLaunchSettled) {
    const startedAt = machine.processes.startedAt?.get(pid);
    const gone = !machine.processes.pids.has(pid)
      || (mine.run.processStartedAt !== undefined && startedAt !== undefined && Math.abs(startedAt - mine.run.processStartedAt) > startTimeSlackMs);
    if (gone) {
      settleGone(mine, report, now, io);
      return;
    }
  }
  if (askedProcesses && pid !== undefined && mine.run.processStartedAt === undefined) {
    const startedAt = machine.processes.startedAt?.get(pid);
    if (startedAt !== undefined && machine.processes.pids.has(pid)) {
      mine = patched(mine, { run: { ...mine.run, processStartedAt: startedAt } }, "process start time noted", now) ?? mine;
    }
  }

  if (inScan && inScan.recordId === mine.id && inScan.sessionId === mine.harnessId && inScan.pid === mine.run.pid &&
      inScan.cwd === mine.run.worktree && inScan.machine === mine.run.machine && inScan.address && inScan.address === mine.run.pane) {
    mine = recoverInterruptedEnd(mine, io.watchingSince, now);
  }
  mine = expireStep(mine, now);

  const leaving = mine.state === "leaving";
  const found: Found = {};
  if (!leaving && scanned && !inScan && (pid === undefined ? mine.state === "live" : askedProcesses)) found["not-in-scan"] = { harnessId: mine.harnessId ?? null, pid: pid ?? null };
  if (mine.reporting && !report && now - mine.run.startedAt > reportWithinMs) found.unreported = { startedAt: mine.run.startedAt };
  const paneLive = mine.run.pane ? listed(machine.panes, mine.run.pane) : undefined;
  if (!leaving && paneLive === false) found["pane-gone"] = { pane: mine.run.pane };
  if (!io.exists(mine.run.worktree)) found["worktree-gone"] = { worktree: mine.run.worktree };
  if (inScan) {
    const differs = {
      ...(pid !== undefined && inScan.pid !== pid ? { pid: [pid, inScan.pid] } : {}),
      ...(mine.run.pane && inScan.address && inScan.address !== mine.run.pane ? { pane: [mine.run.pane, inScan.address] } : {}),
      ...(mine.harnessId && !isProvisionalSessionId(inScan.sessionId) && inScan.sessionId !== mine.harnessId ? { harnessId: [mine.harnessId, inScan.sessionId] } : {}),
    };
    if (Object.keys(differs).length) found["scan-differs"] = differs;
  }
  if (report?.harnessId && mine.harnessId && report.harnessId !== mine.harnessId) found["report-differs"] = { record: mine.harnessId, report: report.harnessId };

  const unasked = new Set<Difference>([
    ...(paneLive !== undefined ? [] : ["pane-gone" as const]),
    ...(scanned ? [] : ["not-in-scan" as const, "scan-differs" as const]),
    ...(askedProcesses || pid === undefined ? [] : ["not-in-scan" as const]),
    ...(leaving ? ["not-in-scan" as const, "pane-gone" as const] : []),
  ]);
  journalDifferences(mine, found, unasked, now);
}

type Gone = { to: "ended"; cause: string } | { to: "lost"; cause: string; reason: string };

export function whyGone(record: SessionRecord, report: Report | undefined, now: number, io: Pick<CheckIo, "bootedAt" | "watchingSince">): Gone {
  if (record.run.startedAt < io.bootedAt(now)) return { to: "lost", cause: wentDown, reason: wentDown };
  const ended = report?.ended === true && record.state !== "starting";
  if (ended && report.at < io.watchingSince) return { to: "lost", cause: endedUnwatched, reason: endedUnwatched };
  if (ended) return { to: "ended", cause: `session ended${report.reason ? `: ${report.reason}` : ""}` };
  return { to: "lost", cause: processGone, reason: processGone };
}

type StepFinish = { to: "parked" | "archived" | "ended" | "lost"; cause: string };

export function stepFinish(leaving: Leaving): StepFinish {
  const reached = (step: Step) => steps.indexOf(leaving.step) >= steps.indexOf(step);
  switch (leaving.intent) {
    case "park":
    case "schedule":
      return { to: "parked", cause: `process-gone while ${leaving.intent === "park" ? "parking" : "scheduling"}: ${leaving.intent === "park" ? "parked" : "scheduled"}` };
    case "archive":
    case "close":
      if (leaving.intent === "close" && leaving.step === "closed") return { to: "ended", cause: "process-gone after a close: closed" };
      if (reached("noted")) return { to: "archived", cause: `process-gone after passe archive: ${leaving.intent === "close" ? "put in the bin" : "archived"}` };
      return { to: "lost", cause: `process-gone before the ${leaving.intent} was noted` };
    case "handoff":
    case "move":
      if (reached("successor-ready")) return { to: "ended", cause: `process-gone after the ${leaving.intent}: handed off` };
      return { to: "lost", cause: `process-gone before the ${leaving.intent} had a successor` };
    case "restart":
      return { to: "lost", cause: "process-gone before the restart" };
  }
}

function journalDifferences(record: SessionRecord, found: Found, unasked: ReadonlySet<Difference>, now: number): void {
  const before = record.differences ?? {};
  const appeared = (Object.keys(found) as Difference[]).filter((kind) => before[kind] === undefined);
  const ended = (Object.keys(before) as Difference[]).filter((kind) => found[kind] === undefined && !unasked.has(kind));
  if (!appeared.length && !ended.length) return;
  let mine = record;
  for (const kind of appeared) {
    mine = patched(mine, { differences: { ...(mine.differences ?? {}), [kind]: now } }, `difference appeared: ${kind}`, now, found[kind]) ?? mine;
  }
  for (const kind of ended) {
    const rest = { ...(mine.differences ?? {}) };
    delete rest[kind];
    patched(mine, { differences: rest }, `difference ended: ${kind}`, now, { since: before[kind] ?? null });
    mine = { ...mine, differences: rest };
  }
}

function recordUnrecorded(scanned: readonly Session[], records: readonly SessionRecord[], machine: RecordSnapshot, now: number): void {
  const named = new Set(records.filter((record) => current.includes(record.state) && record.harnessId).map((record) => record.harnessId!));
  const awaiting = records.filter((record) => record.state === "starting" && !record.harnessId);
  const running = records.filter((record) => current.includes(record.state) && record.run.pid !== undefined && !isHost(record.run.pane));
  for (const session of scanned) {
    if (session.host || (session.pane ?? session.address) === undefined) continue;
    if (named.has(session.sessionId)) continue;
    if (running.some((record) => record.agent === session.agent && record.run.pid === session.pid)) continue;
    if (awaiting.some((record) => record.agent === session.agent && record.run.worktree === session.cwd)) continue;
    const before = recordOfHarness(session.sessionId, records);
    const processStartedAt = machine.processes.startedAt?.get(session.pid);
    const seen = {
      agent: session.agent,
      harnessId: session.sessionId,
      run: {
        worktree: session.cwd,
        ...(session.machine ? { machine: session.machine } : {}),
        ...(session.address ? { pane: session.address } : {}),
        pid: session.pid,
        ...(processStartedAt !== undefined ? { processStartedAt } : {}),
        startedAt: session.startedAt ?? now,
      },
    };
    if (isHandedOffProcess(before, seen)) continue;
    try {
      createRecord({
        origin: "found",
        ...seen,
        ...(before ? { previous: before.id } : {}),
        ...(session.model ? { model: session.model } : {}),
        ...(session.effort ? { effort: session.effort } : {}),
        state: "live",
      }, { cause: "difference appeared: unrecorded", by: "check", detail: { pid: session.pid, ...(before ? { earlier: before.id, earlierState: before.state } : {}) } }, now);
    } catch (error) {
      process.stderr.write(`passe: session record: could not record a found session: ${error instanceof Error ? error.message : String(error)}\n`);
    }
  }
}

function patched(record: SessionRecord, patch: Partial<SessionRecord>, cause: string, now: number, detail?: Record<string, unknown>): SessionRecord | undefined {
  const done = updateRecord(record.id, patch, { cause, by: "check", ...(detail ? { detail } : {}) }, now);
  return done.ok ? done.record : undefined;
}

function moved(record: SessionRecord, to: SessionRecord["state"], entry: Entry, now: number, patch: Partial<SessionRecord> = {}): SessionRecord | undefined {
  const done = changeState(record.id, to, entry, { ...patch, differences: {} }, now);
  return done.ok ? done.record : undefined;
}

export type RecordCheck = { kind: "check"; snapshot: RecordSnapshot; now: number; watchingSince: number };

export function recordChecker(file: string, create?: (file: string) => Worker) {
  const worker = workerRequests<{ check: null }, RecordCheck>(file, "Record checker stopped.", code => `Record checker exited (${code}).`, create);
  let nextCheck = 0;
  let checking = false;
  let stopped = false;
  return {
    async check(machine: Machine, now = Date.now()) {
      if (stopped || checking || now < nextCheck) return;
      nextCheck = now + checkEveryMs;
      checking = true;
      try { await worker.request({ kind: "check", snapshot: recordSnapshot(machine), now, watchingSince }); }
      catch (error) { process.stderr.write(`passe: session record check failed: ${error instanceof Error ? error.message : String(error)}\n`); }
      finally {
        checking = false;
        if (stopped) worker.stop();
      }
    },
    renew: worker.renew,
    stop() {
      stopped = true;
      if (!checking) worker.stop();
    },
  };
}
