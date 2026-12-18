import { taskOf } from "./about.ts";
import type { Agent, TaskChoice } from "./agent.ts";
import { isExpoCwd } from "./expo.ts";
import type { Processes, Session } from "./line.ts";
import type { Stalled } from "./parked.ts";
import type { WaitStep } from "./parking.ts";
import { recordOfSession, type Identity } from "./record-steps.ts";
import type { Restart } from "./rowmenu.ts";
import { current, isHandedOffProcess, startTimeSlackMs, type SessionRecord } from "./session-record.ts";

export type StepLabels = {
  parking?: boolean;
  scheduling?: boolean;
  waitStep?: WaitStep;
  archiving?: boolean;
  closing?: boolean;
  stalled?: Stalled;
  handingOff?: Agent;
  moving?: TaskChoice;
  restarting?: string;
  pendingRestart?: Restart;
};

export function stepOf(record: SessionRecord | undefined, agent: Agent): StepLabels {
  const leaving = record?.state === "leaving" ? record.leaving : null;
  if (!leaving) return {};
  const detail = leaving.detail ?? {};
  switch (leaving.intent) {
    case "park":
      return { parking: true, ...waitStepOf(detail) };
    case "schedule":
      return { parking: true, scheduling: true, ...waitStepOf(detail) };
    case "archive":
      return { archiving: true, ...stalledOf(detail) };
    case "close":
      return { archiving: true, closing: true, ...stalledOf(detail) };
    case "handoff":
      return { handingOff: (detail.agent as Agent | undefined) ?? agent };
    case "move": {
      const target = (detail.target ?? detail.agent) as TaskChoice | undefined;
      return target ? { moving: target } : {};
    }
    case "restart": {
      const want = detail.want as Restart | undefined;
      return want?.label ? { restarting: want.label, pendingRestart: want } : {};
    }
  }
}

function waitStepOf(detail: Record<string, unknown>): { waitStep?: WaitStep } {
  const { label, doing, menu } = detail;
  return typeof label === "string" && typeof doing === "string" && typeof menu === "string" ? { waitStep: { label, doing, menu } } : {};
}

function stalledOf(detail: Record<string, unknown>): { stalled?: Stalled } {
  return detail.stalled === "missing" || detail.stalled === "ignored" ? { stalled: detail.stalled } : {};
}

export type Matched = { of(session: Identity): SessionRecord | undefined; unmatched(): SessionRecord[]; running: readonly SessionRecord[] };

export function matchRecords(records: readonly SessionRecord[]): Matched {
  const running = records.filter((record) => current.includes(record.state));
  const taken = new Set<string>();
  return {
    of(session) {
      const record = recordOfSession(session, running);
      if (record) taken.add(record.id);
      return record;
    },
    unmatched: () => running.filter((record) => !taken.has(record.id)),
    running,
  };
}

export type Scanned = Pick<Session, "agent" | "pid" | "cwd" | "pane" | "machine">;

export type PasseLineage = {
  started(record: SessionRecord | undefined): boolean;
  owns(session: Scanned, record: SessionRecord | undefined): boolean;
};

export function passeLineage(records: readonly SessionRecord[], processes: Pick<Processes, "startedAt">): PasseLineage {
  const byId = new Map(records.map((record) => [record.id, record]));
  const started = (record: SessionRecord | undefined): boolean => {
    const seen = new Set<string>();
    for (let at = record; at && !seen.has(at.id); at = at.previous ? byId.get(at.previous) : undefined) {
      if (at.origin === "launched") return true;
      seen.add(at.id);
    }
    return false;
  };
  const ours = records.filter((record) => started(record));
  const running = ours.filter((record) => current.includes(record.state));
  const processKey = (machine: string | undefined, agent: Agent, pid: number) => `${machine ?? ""}\0${agent}\0${pid}`;
  const paneKey = (machine: string | undefined, pane: string) => `${machine ?? ""}\0${pane}`;
  const byProcess = new Map<string, SessionRecord[]>();
  for (const record of ours) {
    if (record.run.pid === undefined) continue;
    const key = processKey(record.run.machine, record.agent, record.run.pid);
    byProcess.set(key, [...byProcess.get(key) ?? [], record]);
  }
  const panes = new Set(running.flatMap((record) => record.run.pane ? [paneKey(record.run.machine, record.run.pane)] : []));
  const sameProcess = (record: SessionRecord, session: Scanned) => {
    const startedAt = session.machine ? undefined : processes.startedAt?.get(session.pid);
    if (record.run.processStartedAt === undefined || startedAt === undefined) return current.includes(record.state);
    return Math.abs(startedAt - record.run.processStartedAt) <= startTimeSlackMs;
  };
  return {
    started,
    owns(session, record) {
      return started(record)
        || (byProcess.get(processKey(session.machine, session.agent, session.pid)) ?? []).some((one) => sameProcess(one, session))
        || (session.pane !== undefined && panes.has(paneKey(session.machine, session.pane)))
        || running.some((one) => one.state === "starting" && one.run.pid === undefined && one.agent === session.agent && one.run.worktree === session.cwd);
    },
  };
}

export function inExpoTree(cwd: string): boolean {
  return isExpoCwd(cwd);
}

export function unseenRecords(unmatched: readonly SessionRecord[], processes: Processes): SessionRecord[] {
  return unmatched.filter((record) => {
    const pid = record.run.pid;
    if (pid === undefined || inExpoTree(record.run.worktree) || !processes.args.has(pid)) return false;
    const startedAt = processes.startedAt?.get(pid);
    return record.run.processStartedAt === undefined || startedAt === undefined || Math.abs(startedAt - record.run.processStartedAt) <= startTimeSlackMs;
  });
}

export function lostToBringBack(records: readonly SessionRecord[], busyTasks: ReadonlySet<string>, task: (cwd: string) => string = taskOf): SessionRecord[] {
  const { started } = passeLineage(records, {});
  const newest = new Map<string, SessionRecord>();
  const byId = new Map<string, SessionRecord>();
  for (const record of records) {
    if (!record.harnessId) continue;
    byId.set(record.id, record);
    const had = newest.get(record.harnessId);
    if (!had || record.since > had.since) newest.set(record.harnessId, record);
  }
  return [...newest.values()].filter((record) =>
    record.state === "lost"
    && record.dismissed === undefined
    && started(record)
    && !(record.origin === "found" && record.previous && isHandedOffProcess(byId.get(record.previous), record))
    && !inExpoTree(record.run.worktree)
    && !busyTasks.has(task(record.run.worktree)));
}

export function wentWords(reason: string | undefined): string | undefined {
  return reason?.replace(/^process-gone/, "its process stopped");
}
