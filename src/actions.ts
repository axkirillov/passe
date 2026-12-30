import type { Bucket, ParkedRow, Session } from "./line.ts";
import { steps } from "../plugins/waiting/steps.ts";
import type { WakeDetail, ReadyStart as Ready, WaitingCard as Card, WaitingAction } from "./plugin-api.ts";
import { waitingFor } from "./rowmenu.ts";

export type Lifecycle = "park" | "snooze" | "schedule" | "archive" | "done" | "close";

export type { ReadyStart as Ready, WaitingCard as Card, WaitingStep as Step, WakeChoice, WakeDetail, WakeTarget } from "./plugin-api.ts";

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

export const endedWithProblem = "It ended with a problem";

export function notDone(act: Lifecycle, result?: { why: string; uncertain?: true }): string {
  return result?.uncertain ? "Waiting for the handoff note" : failureTitles[act];
}

const states: Record<Bucket, string> = { needsYou: "needs you", idle: "idle", working: "working", noWindow: "no window" };

export function cardOf(session: Session, actions: readonly WaitingAction[] = steps): Card | undefined {
  if (session.bucket === "noWindow") return undefined;
  const note = waitingFor(session);
  const state = session.closing ? "closing" : session.archiving ? "archiving" : session.waitStep ? session.waitStep.label.toLowerCase() : session.scheduling ? "scheduling" : session.parking ? "parking" : states[session.bucket];
  return {
    sessionId: session.sessionId,
    cwd: session.cwd,
    title: session.named ?? session.worktree,
    meta: [session.repo, session.agent, state].filter(Boolean).join(" · "),
    note,
    actions: note ? [] : actions,
  };
}

export function readyOf(scheduled: readonly ParkedRow[], detail?: (one: ParkedRow) => WakeDetail): Ready[] {
  return scheduled
    .filter((one) => one.readyAt !== undefined && one.wake)
    .sort((a, b) => a.readyAt! - b.readyAt!)
    .map((one) => ({ one, detail: detail?.(one) }))
    .map(({ one, detail }) => ({
      ...detail,
      key: one.key,
      readyAt: one.readyAt!,
      agent: one.agent,
      sessionId: one.sessionId,
      title: one.worktree,
      meta: [one.repo, one.ticket?.key, ...(one.prs ?? (one.pr ? [one.pr] : [])).map(pr => `PR #${pr.number}`), one.workflowPhase, one.model ?? one.agent, one.effort].filter(Boolean).join(" · "),
      why: detail?.why ?? "",
      note: one.note,
    }));
}

