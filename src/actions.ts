import type { Bucket, ParkedRow, Session } from "./line.ts";
import type { Parked } from "./parked.ts";
import { waitingFor } from "./rowmenu.ts";

export type Lifecycle = "park" | "snooze" | "schedule" | "archive" | "done" | "close";

export type Step = "snooze" | "schedule";

export type Action = { act: Lifecycle; label: string; says: string };

export type Card = { sessionId: string; cwd: string; title: string; meta: string; note?: string; actions: Action[] };

const snooze: Action = { act: "snooze", label: "Snooze it…", says: "as Park, and it comes back at a time you choose" };
const schedule: Action = { act: "schedule", label: "Schedule it…", says: "as Park, and it comes back when a condition you write is true" };

export const underway: Record<Lifecycle, string> = {
  park: "Parking",
  snooze: "Snoozing",
  schedule: "Scheduling",
  archive: "Archiving",
  done: "Ending the task",
  close: "Closing",
};

const failureTitles: Record<Lifecycle, string> = {
  park: "It was not parked",
  snooze: "It was not snoozed",
  schedule: "It was not scheduled",
  archive: "It was not archived",
  done: "The task was not ended",
  close: "It was not closed",
};

export function notDone(act: Lifecycle, result?: { why: string; uncertain?: true }): string {
  return result?.uncertain ? "Waiting for the handoff note" : failureTitles[act];
}

const states: Record<Bucket, string> = { needsYou: "needs you", idle: "idle", working: "working", noWindow: "no window" };

export function cardOf(session: Session): Card | undefined {
  if (session.bucket === "noWindow") return undefined;
  const note = waitingFor(session);
  const state = session.closing ? "closing" : session.archiving ? "archiving" : session.waitStep ? session.waitStep.label.toLowerCase() : session.scheduling ? "scheduling" : session.parking ? "parking" : states[session.bucket];
  return {
    sessionId: session.sessionId,
    cwd: session.cwd,
    title: session.named ?? session.worktree,
    meta: [session.repo, session.agent, state].filter(Boolean).join(" · "),
    note,
    actions: note ? [] : [snooze, schedule],
  };
}

export type WakeTarget = Pick<Parked, "key" | "agent" | "sessionId"> & { readyAt: number };
export type WakeChoice = WakeTarget & { wake: boolean };
export type WakeDetail = { taskTitle?: string; handoff?: string; impact?: string };
export type Ready = WakeTarget & WakeDetail & { title: string; meta: string; why: string; note?: string };

export function readyOf(scheduled: readonly ParkedRow[], detail?: (one: ParkedRow) => WakeDetail): Ready[] {
  return scheduled
    .filter((one) => one.readyAt !== undefined && one.wake)
    .sort((a, b) => a.readyAt! - b.readyAt!)
    .map((one) => ({
      ...detail?.(one),
      key: one.key,
      readyAt: one.readyAt!,
      agent: one.agent,
      sessionId: one.sessionId,
      title: one.worktree,
      meta: [one.repo, one.ticket?.key, one.pr && `PR #${one.pr.number}`, one.workflowPhase, one.model ?? one.agent, one.effort].filter(Boolean).join(" · "),
      why: one.wake && "command" in one.wake ? (one.wake.waitingOn ?? `${one.wake.command} exited 0`) : one.wake && "relay" in one.wake ? "you answered its relay window" : "its snooze ended",
      note: one.note,
    }));
}

