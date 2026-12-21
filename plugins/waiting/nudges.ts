import { heldByRelay } from "../../src/border.ts";
import type { Session } from "../../src/line.ts";
import { leaveLines } from "../../src/handoff-plugins.ts";
import { askToParkOnRelay } from "./messages.ts";
import type { SendLater } from "../../src/send.ts";

export const assumedCacheLifeMs = 60 * 60_000;
export const longCacheRelayParkRatio = 0.8;
export function scheduleRequest(): string {
  return [...leaveLines(), "Write a note and schedule yourself with `passe schedule`."].join(" ");
}

export function halfCacheLife(session: Session): number {
  return (session.cacheLifeMs ?? assumedCacheLifeMs) / 2;
}

export function relayParkDelay(session: Session): number {
  const life = session.cacheLifeMs ?? assumedCacheLifeMs;
  return life >= assumedCacheLifeMs ? Math.round(life * longCacheRelayParkRatio) : life / 2;
}

export async function askToScheduleLongWait(session: Session, asked: Map<string, number>, lastSeenOnRelay: Map<string, number>, send: SendLater, now = Date.now()): Promise<boolean> {
  if (heldByRelay(session)) {
    lastSeenOnRelay.set(session.sessionId, now);
    return false;
  }
  const idleSince = session.statusUpdatedAt === undefined ? undefined : Math.max(session.statusUpdatedAt, lastSeenOnRelay.get(session.sessionId) ?? 0);
  if (!session.address || !session.backgroundJob || idleSince === undefined || now - idleSince < halfCacheLife(session)) return false;
  if (session.handingOff || session.moving
    || session.restarting || session.parking || session.scheduling || session.archiving || session.closing) return false;
  if (asked.get(session.sessionId) === idleSince) return false;
  const sent = await send(session, scheduleRequest());
  if (!sent.ok) throw new Error(sent.why ?? "the request to schedule could not be pasted.");
  asked.set(session.sessionId, idleSince);
  return true;
}

export async function parkOnUnansweredRelay(session: Session, asked: Set<string>, send: SendLater, now = Date.now()): Promise<boolean> {
  if (session.relay?.hasDoneAsk) return false;
  const round = session.relay?.round;
  const idleSince = session.statusUpdatedAt;
  if (!session.address || !round || session.status !== "idle" || idleSince === undefined || now - idleSince < relayParkDelay(session)) return false;
  if (session.handingOff || session.moving || session.restarting || session.parking || session.scheduling || session.archiving || session.closing) return false;
  if (asked.has(round)) return false;
  const done = await askToParkOnRelay(session, round, send);
  if (!done.ok) throw new Error(done.why);
  asked.add(round);
  return true;
}
