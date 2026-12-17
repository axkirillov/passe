import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { heldForAnswer, heldForMove } from "./border.ts";
import { messagePath } from "./continuation.ts";
import type { Session } from "./line.ts";
import type { SendLater } from "./send.ts";

export const firstReminder = 150_000;
export const reminderInterval = 10_000;

export const handoffRequest = [
  "Stop the session and hand it over.",
  "Bring your log up to date, then write a short message for the next session to a markdown file: where you stopped and what comes next.",
  "Then run `passe handoff --message <file.md>` as your last action, and do nothing after it.",
].join(" ");

export function betweenTurns(session: Session): boolean {
  return session.status === "idle" || session.backgroundJob === true;
}

function settling(session: Session): boolean {
  return !!(session.restarting || session.handingOff || session.parking || session.archiving)
    || session.status === "starting" || session.status === "waiting";
}

function endedTurnSince(session: Session, remindedAt: number): boolean {
  return session.status === "idle" && (session.statusUpdatedAt ?? 0) > remindedAt;
}

export async function askToMove(session: Session, asked: Set<string>, send: SendLater): Promise<void> {
  if (!session.address || asked.has(session.sessionId) || heldForMove(session) || settling(session)) return;
  const sent = await send(session, handoffRequest);
  if (!sent.ok) throw new Error(sent.why ?? "the handoff request could not be pasted.");
  asked.add(session.sessionId);
}

export async function remindToHandOff(session: Session, send: SendLater): Promise<void> {
  if (!session.address || heldForAnswer(session) || session.moving || settling(session)) return;
  if (session.context === undefined || session.context < firstReminder) return;
  const state = join(dirname(messagePath(session)), "reminded-at");
  let last = firstReminder - reminderInterval;
  try {
    last = Number(await readFile(state, "utf8"));
    if (!Number.isSafeInteger(last) || last < firstReminder || (last - firstReminder) % reminderInterval !== 0) {
      throw new Error(`invalid continuation reminder state: ${state}`);
    }
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  const threshold = firstReminder + Math.floor((session.context - firstReminder) / reminderInterval) * reminderInterval;
  if (threshold <= last) return;
  if (last >= firstReminder && !endedTurnSince(session, (await stat(state)).mtimeMs)) return;
  const sent = await send(session, handoffRequest);
  if (!sent.ok) throw new Error(sent.why ?? "the handoff request could not be pasted.");
  await mkdir(dirname(state), { recursive: true });
  await writeFile(`${state}.tmp`, String(threshold) + "\n");
  await rename(`${state}.tmp`, state);
}
