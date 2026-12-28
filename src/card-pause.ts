import { existsSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { access, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { askOf, asksDir, type Ask } from "./ask.ts";
import type { QueuedRequest } from "./plugin-api.ts";

const deadlineFile = (kind: string) => join(asksDir(kind), ".paused-until");
const showSuffix = ".show-while-paused";
const showMark = (file: string) => file + showSuffix;
const validDeadline = (until: number) => Number.isSafeInteger(until) && until > 0 && until <= 8.64e15;

export function showWhilePaused(file: string) {
  writeFileSync(showMark(file), "");
}

export function pausedUntil(kind: string, now = Date.now()): number | undefined {
  try {
    const until = Number(readFileSync(deadlineFile(kind), "utf8"));
    return validDeadline(until) && until > now ? until : undefined;
  } catch {
    return undefined;
  }
}

export function queueCard(file: string) {
  const ask = askOf(file);
  if (!ask || !pausedUntil(ask.kind)) throw new Error("The pause has ended, so this card stays open.");
  rmSync(showMark(ask.file), { force: true });
}

function hideWaitingCards(kind: string) {
  const dir = asksDir(kind);
  for (const name of readdirSync(dir)) if (name.endsWith(showSuffix)) rmSync(join(dir, name), { force: true });
}

export function pauseCards(kind: string, until: unknown) {
  if (typeof until !== "number" || !Number.isSafeInteger(until) || until <= Date.now() || until > 8.64e15) {
    throw new Error("Choose a date and time in the future.");
  }
  const file = deadlineFile(kind);
  const temp = file + "." + process.pid;
  writeFileSync(temp, String(until));
  hideWaitingCards(kind);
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

const pausedAsks = (cards: QueuedRequest[], pauses: Map<string, number>, now: number) =>
  cards.flatMap(card => askOf(card.source) ?? []).filter(ask => pauses.get(ask.kind)! > now);

function visible(cards: QueuedRequest[], pauses: Map<string, number>, shownAnyway: Set<string>, now: number, onPaused?: OnPaused) {
  const hidden: PausedCard[] = [];
  const shown = cards.flatMap(card => {
    const ask = askOf(card.source);
    if (!ask) return [card];
    const until = pauses.get(ask.kind);
    if (!until || !validDeadline(until) || until <= card.at || (until > now && shownAnyway.has(ask.file))) return [card];
    if (until <= now) return [{ ...card, at: until, askedAt: card.at }];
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
  const shownAnyway = pausedAsks(cards, pauses, now).filter(ask => existsSync(showMark(ask.file)));
  return visible(cards, pauses, new Set(shownAnyway.map(ask => ask.file)), now);
}

export async function readVisibleCards(cards: QueuedRequest[], now = Date.now(), onPaused?: OnPaused) {
  const pauses = deadlines(cards);
  await Promise.all([...pauses.keys()].map(async kind => {
    try { pauses.set(kind, Number(await readFile(deadlineFile(kind), "utf8"))); } catch {}
  }));
  const shownAnyway = new Set<string>();
  await Promise.all(pausedAsks(cards, pauses, now).map(ask => access(showMark(ask.file)).then(() => shownAnyway.add(ask.file), () => {})));
  return visible(cards, pauses, shownAnyway, now, onPaused);
}

export function pauseNotices(deliver: (sessionId: string, message: string) => Promise<boolean>) {
  const tracked = new Map<string, number>();

  async function notify({ file, kind, sessionId, until }: PausedCard) {
    const marker = file + ".pause-notice";
    const previous = await readFile(marker, "utf8").catch(() => "");
    if (previous === String(until) || tracked.get(file) !== until || until <= Date.now()) return;
    const message = `Passe: Your ${kind} card is queued. Reviews are paused until ${new Date(until).toString()}. The card will return automatically and still needs an answer, also if this session parks or hands over. No need to resubmit. passe card status prints its state.`;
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
