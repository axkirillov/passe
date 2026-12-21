import type { SendLater, WaitingApi, WaitingSession as Session } from "passe/plugin-api";

export const assumedCacheLifeMs = 60 * 60_000;
export function scheduleRequest(passe: Pick<WaitingApi, "leaveLines">): string {
  return [...passe.leaveLines(), "Write a note and schedule yourself with `passe schedule`."].join(" ");
}

export function halfCacheLife(session: Session): number {
  return (session.cacheLifeMs ?? assumedCacheLifeMs) / 2;
}

export async function askToScheduleLongWait(passe: WaitingApi, session: Session, asked: Map<string, number>, lastSeenOnRequest: Map<string, number>, send: SendLater, now = Date.now()): Promise<boolean> {
  if (session.request !== undefined) {
    lastSeenOnRequest.set(session.sessionId, now);
    return false;
  }
  const idleSince = session.statusUpdatedAt === undefined ? undefined : Math.max(session.statusUpdatedAt, lastSeenOnRequest.get(session.sessionId) ?? 0);
  if (!session.address || !session.backgroundJob || idleSince === undefined || now - idleSince < halfCacheLife(session)) return false;
  if (session.handingOff || session.moving
    || session.restarting || session.parking || session.scheduling || session.archiving || session.closing) return false;
  if (asked.get(session.sessionId) === idleSince) return false;
  const sent = await send(session, scheduleRequest(passe));
  if (!sent.ok) throw new Error(sent.why ?? "the request to schedule could not be pasted.");
  asked.set(session.sessionId, idleSince);
  return true;
}

