import type { Session } from "./line.ts";
import type { TaskChoice } from "./agent.ts";
import { movable } from "./move.ts";

export type Want =
  | { kind: "wait"; target: TaskChoice }
  | { kind: "cancel" }
  | { kind: "no"; why: string };

export function heldByRequest(session: Session): boolean {
  return session.request !== undefined;
}

export function heldForAnswer(session: Session): boolean {
  return heldByRequest(session) || (session.unread?.length ?? 0) > 0;
}

export function heldForHandoff(session: Session): boolean {
  return heldByRequest(session) && !session.request?.onlyDoneAsk;
}

export function heldForMove(session: Session): boolean {
  return heldForHandoff(session) || (session.unread?.length ?? 0) > 0;
}

export function wantMove(session: Session, target: TaskChoice): Want {
  if (sameChoice(session.moving, target)) return { kind: "cancel" };
  const why = movable(session, target);
  if (why) return { kind: "no", why };
  return { kind: "wait", target };
}

export function sameChoice(a: TaskChoice | undefined, b: TaskChoice): boolean {
  return a === b || (typeof a === "object" && typeof b === "object" && a.model === b.model && a.effort === b.effort && a.chrome === b.chrome);
}

export function movesWaiting(sessions: readonly Session[]): Session[] {
  return sessions.filter((session) => session.moving !== undefined);
}
