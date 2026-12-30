import { existsSync, rmSync, writeFileSync } from "node:fs";
import { access, writeFile } from "node:fs/promises";
import { askOf, type Ask } from "./ask.ts";
import type { QueuedRequest } from "./plugin-api.ts";

const queuedMark = (file: string) => file + ".queued";
const noticeMark = (file: string) => file + ".queue-notice";
const exists = (file: string) => access(file).then(() => true, () => false);

export function queueCard(file: string) {
  const ask = askOf(file);
  if (!ask) throw new Error("This card cannot be queued.");
  writeFileSync(queuedMark(ask.file), "");
}

export function unqueueCard(file: string) {
  rmSync(queuedMark(file), { force: true });
}

export type OnQueued = (cards: Ask[]) => void;

export function visibleCards(cards: QueuedRequest[]) {
  return cards.filter(card => {
    const ask = askOf(card.source);
    return !ask || !existsSync(queuedMark(ask.file));
  });
}

export async function readVisibleCards(cards: QueuedRequest[], onQueued?: OnQueued) {
  const read = await Promise.all(cards.map(async card => {
    const ask = askOf(card.source);
    return { card, queued: ask && await exists(queuedMark(ask.file)) ? ask : undefined };
  }));
  onQueued?.(read.flatMap(({ queued }) => queued ?? []));
  return read.filter(({ queued }) => !queued).map(({ card }) => card);
}

export function queueNotices(deliver: (sessionId: string, message: string) => Promise<boolean>) {
  const tracked = new Set<string>();

  async function notify({ file, kind, sessionId }: Ask) {
    if (await exists(noticeMark(file)) || !tracked.has(file)) return;
    const message = `Passe: The user put your ${kind} card in the queue to answer later. It still needs an answer, also if this session parks or hands over. No need to resubmit. passe card status prints its state.`;
    if (await deliver(sessionId, message).catch(() => false)) await writeFile(noticeMark(file), "").catch(() => {});
    else tracked.delete(file);
  }

  return async (cards: Ask[]) => {
    const pending = new Set(cards.map(card => card.file));
    for (const file of tracked) if (!pending.has(file)) tracked.delete(file);
    await Promise.all(cards.map(async card => {
      if (tracked.has(card.file)) return;
      tracked.add(card.file);
      await notify(card);
    }));
  };
}
