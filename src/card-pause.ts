import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { askOf, asksDir } from "./ask.ts";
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

function visible(cards: QueuedRequest[], pauses: Map<string, number>, now: number) {
  return cards.flatMap(card => {
    const kind = askOf(card.source)?.kind;
    const until = kind && pauses.get(kind);
    if (!until || !Number.isSafeInteger(until) || until > 8.64e15 || until <= card.at) return [card];
    return until > now ? [] : [{ ...card, at: until }];
  });
}

export function visibleCards(cards: QueuedRequest[], now = Date.now()) {
  const pauses = deadlines(cards);
  for (const kind of pauses.keys()) {
    try { pauses.set(kind, Number(readFileSync(deadlineFile(kind), "utf8"))); } catch {}
  }
  return visible(cards, pauses, now);
}

export async function readVisibleCards(cards: QueuedRequest[], now = Date.now()) {
  const pauses = deadlines(cards);
  await Promise.all([...pauses.keys()].map(async kind => {
    try { pauses.set(kind, Number(await readFile(deadlineFile(kind), "utf8"))); } catch {}
  }));
  return visible(cards, pauses, now);
}
