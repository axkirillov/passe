import { expoFeedbackGuide } from "./expo.ts";
import type { Session } from "./line.ts";
import type { IdleNudge, IdleSession } from "./plugins.ts";

export const expoIdleBeforeReminder = 20_000;
export const expoReminder = "The Done card closed without confirmation. " + expoFeedbackGuide;

export type Idleness = { idleSince: number; nudged: boolean };
export type Nudging = Map<string, Idleness>;
export type IdleCheck = (session: IdleSession) => IdleNudge | undefined;
export type DueNudge = { session: Session; message: string };

export function idleSessionOf(session: Session): IdleSession {
  return {
    sessionId: session.sessionId,
    worktree: session.worktree,
    ...(session.workflow && { workflow: { name: session.workflow.name, phase: session.workflow.phase, status: session.workflow.status } }),
  };
}

export function dueNudges(sessions: readonly Session[], nudging: Nudging, now: number, check: IdleCheck | undefined): DueNudge[] {
  const due: DueNudge[] = [];
  const present = new Set<string>();
  for (const session of sessions) {
    present.add(session.sessionId);
    const was = nudging.get(session.sessionId) ?? { idleSince: now, nudged: false };
    if (session.bucket !== "idle" || session.request) {
      nudging.set(session.sessionId, { idleSince: now, nudged: was.nudged });
      continue;
    }
    nudging.set(session.sessionId, was);
    if (was.nudged || !nudgeable(session)) continue;
    const nudge = session.expo ? { after: expoIdleBeforeReminder, message: expoReminder } : check?.(idleSessionOf(session));
    if (!nudge || now - was.idleSince < nudge.after) continue;
    due.push({ session, message: nudge.message });
  }
  for (const id of nudging.keys()) if (!present.has(id)) nudging.delete(id);
  return due;
}

export function nudged(nudging: Nudging, session: Session): void {
  const idle = nudging.get(session.sessionId);
  if (idle) nudging.set(session.sessionId, { ...idle, nudged: true });
}

function nudgeable(session: Session): boolean {
  const workflow = session.workflow?.status;
  const ready = session.expo ? !!session.expo.feedback && !session.expo.unrouted && !session.closing
    : !workflow || workflow === "running" || workflow === "completed";
  return session.origin === "launched" && !!session.address && ready && !session.parking && !session.scheduling && !session.archiving
    && !session.restarting && !session.moving && !session.handingOff;
}
