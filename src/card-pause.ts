import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { askOf, asksDir, type Ask } from "./ask.ts";
import type { QueuedRequest } from "./plugin-api.ts";

const deadlineFile = (kind: string) => join(asksDir(kind), ".paused-until");

export function pauseCards(kind: string, until: unknown) {
  if (typeof until !== "number" || !Number.isSafeInteger(until) || until <= Date.now() || until > 8.64e15) {
    throw new Error("Choose a date and time in the future.");
  }
  const file = deadlineFile(kind);
  const temp = file + "." + process.pid;
  writeFileSync(temp, String(until));
  renameSync(temp, file);
}

function deadlines(cards: QueuedRequest[]) {
  const pauses = new Map<string, number>();
  for (const card of cards) {
    const ask = askOf(card.source);
    if (ask) pauses.set(ask.kind, 0);
  }
  return pauses;
}

export type PausedCard = Ask & { until: number };
export type OnPaused = (cards: PausedCard[]) => void;

function visible(cards: QueuedRequest[], pauses: Map<string, number>, now: number, onPaused?: OnPaused) {
  const hidden: PausedCard[] = [];
  const shown = cards.flatMap(card => {
    const ask = askOf(card.source);
    if (!ask) return [card];
    const until = pauses.get(ask.kind);
    if (!until || !Number.isSafeInteger(until) || until > 8.64e15 || until <= card.at) return [card];
    if (until <= now) return [{ ...card, at: until }];
    hidden.push({ ...ask, until });
    return [];
  });
  onPaused?.(hidden);
  return shown;
}

export function visibleCards(cards: QueuedRequest[], now = Date.now()) {
  const pauses = deadlines(cards);
  for (const kind of pauses.keys()) {
    try { pauses.set(kind, Number(readFileSync(deadlineFile(kind), "utf8"))); } catch {}
  }
  return visible(cards, pauses, now);
}

export async function readVisibleCards(cards: QueuedRequest[], now = Date.now(), onPaused?: OnPaused) {
  const pauses = deadlines(cards);
  await Promise.all([...pauses.keys()].map(async kind => {
    try { pauses.set(kind, Number(await readFile(deadlineFile(kind), "utf8"))); } catch {}
  }));
  return visible(cards, pauses, now, onPaused);
}

export function pauseNotices(deliver: (sessionId: string, message: string) => Promise<boolean>) {
  const tracked = new Map<string, number>();

  async function notify({ file, kind, sessionId, until }: PausedCard) {
    const marker = file + ".pause-notice";
    const previous = await readFile(marker, "utf8").catch(() => "");
    if (previous === String(until) || tracked.get(file) !== until || until <= Date.now()) return;
    const message = `Passe: Your ${kind} card is queued. Reviews are paused until ${new Date(until).toString()}. The card will return automatically and still needs an answer. No need to resubmit.`;
    if (await deliver(sessionId, message).catch(() => false)) {
      await writeFile(marker, String(until)).catch(() => {});
    } else if (tracked.get(file) === until) {
      tracked.delete(file);
    }
  }

  return async (cards: PausedCard[]) => {
    const pending = new Set(cards.map(card => card.file));
    for (const file of tracked.keys()) if (!pending.has(file)) tracked.delete(file);
    await Promise.all(cards.map(async card => {
      if (tracked.get(card.file) === card.until) return;
      tracked.set(card.file, card.until);
      await notify(card);
    }));
  };
}
