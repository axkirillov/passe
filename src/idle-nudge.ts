import { expoFeedbackGuide } from "./expo.ts";
import type { Session } from "./line.ts";

export const idleBeforeNudge = 20_000;

export function nudgeMessage(session: Session): string {
  if (session.expo) return "The Done card closed without confirmation. " + expoFeedbackGuide;
  if (session.workflow?.status === "running") {
    return [
      `You are idle in the middle of the ${session.workflow.phase} phase of the ${session.workflow.name} workflow, and a session should not be idle until its phase is finished.`,
      "If the phase is finished, update the log, write a short message for the next phase to a markdown file, and run `passe phase done --message <file.md>`. Do not ask the user whether to close the phase; that decision is yours.",
      "If it is not finished, carry on. If you need the user, ask through relay.",
    ].join(" ");
  }
  return [
    "You are idle, and a session should not be idle until its task is finished.",
    "If it is finished, write why into a markdown file and run passe task done --message <file.md> in the background, as you would run relay.",
    "If it is not finished, carry on. If you need the user, ask through relay.",
  ].join(" ");
}

export type Idleness = { idleSince: number; nudged: boolean };
export type Nudging = Map<string, Idleness>;

export function dueNudges(sessions: readonly Session[], nudging: Nudging, now: number): Session[] {
  const due: Session[] = [];
  const present = new Set<string>();
  for (const session of sessions) {
    present.add(session.sessionId);
    const was = nudging.get(session.sessionId) ?? { idleSince: now, nudged: false };
    if (session.bucket !== "idle" || session.relay) {
      nudging.set(session.sessionId, { idleSince: now, nudged: was.nudged });
      continue;
    }
    nudging.set(session.sessionId, was);
    if (was.nudged || !nudgeable(session)) continue;
    if (now - was.idleSince < idleBeforeNudge) continue;
    due.push(session);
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
