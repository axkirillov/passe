import { existsSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { access, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { askOf, asksDir, type Ask } from "./ask.ts";
import type { QueuedRequest } from "./plugin-api.ts";

type Pause = { since: number; ended?: number };

const pauseFile = (kind: string) => join(asksDir(kind), ".pause");
const showSuffix = ".show-while-paused";
const showMark = (file: string) => file + showSuffix;
const validTime = (at: unknown): at is number => typeof at === "number" && Number.isSafeInteger(at) && at > 0;

function parsePause(text: string): Pause | undefined {
  const { since, ended } = JSON.parse(text) ?? {};
  if (!validTime(since)) return undefined;
  return { since, ...(validTime(ended) && { ended }) };
}

function readPause(kind: string): Pause | undefined {
  try { return parsePause(readFileSync(pauseFile(kind), "utf8")); } catch { return undefined; }
}

function writePause(kind: string, pause: Pause) {
  const file = pauseFile(kind);
  const temp = file + "." + process.pid;
  writeFileSync(temp, JSON.stringify(pause));
  renameSync(temp, file);
}

const active = (pause: Pause | undefined): pause is Pause => !!pause && pause.ended === undefined;

export function showWhilePaused(file: string) {
  writeFileSync(showMark(file), "");
}

export function isPaused(kind: string): boolean {
  return active(readPause(kind));
}

export function queueCard(file: string) {
  const ask = askOf(file);
  if (!ask || !isPaused(ask.kind)) throw new Error("The pause has ended, so this card stays open.");
  rmSync(showMark(ask.file), { force: true });
}

function hideWaitingCards(kind: string) {
  const dir = asksDir(kind);
  for (const name of readdirSync(dir)) if (name.endsWith(showSuffix)) rmSync(join(dir, name), { force: true });
}

export function pauseCards(kind: string, now = Date.now()) {
  if (isPaused(kind)) return;
  hideWaitingCards(kind);
  writePause(kind, { since: now });
}

export function resumeCards(kind: string, now = Date.now()) {
  const pause = readPause(kind);
  if (active(pause)) writePause(kind, { ...pause, ended: now });
}

type Pauses = Map<string, Pause | undefined>;

const kindsOf = (cards: QueuedRequest[]) => [...new Set(cards.flatMap(card => askOf(card.source)?.kind ?? []))];

export type PausedCard = Ask & { since: number };
export type OnPaused = (cards: PausedCard[]) => void;

const pausedAsks = (cards: QueuedRequest[], pauses: Pauses) =>
  cards.flatMap(card => askOf(card.source) ?? []).filter(ask => active(pauses.get(ask.kind)));

function visible(cards: QueuedRequest[], pauses: Pauses, shownAnyway: Set<string>, onPaused?: OnPaused) {
  const hidden: PausedCard[] = [];
  const shown = cards.flatMap(card => {
    const ask = askOf(card.source);
    const pause = ask && pauses.get(ask.kind);
    if (!ask || !pause) return [card];
    if (pause.ended !== undefined) return pause.ended <= card.at ? [card] : [{ ...card, at: pause.ended, askedAt: card.at }];
    if (shownAnyway.has(ask.file)) return [card];
    hidden.push({ ...ask, since: pause.since });
    return [];
  });
  onPaused?.(hidden);
  return shown;
}

export function visibleCards(cards: QueuedRequest[]) {
  const pauses: Pauses = new Map(kindsOf(cards).map(kind => [kind, readPause(kind)]));
  const shownAnyway = pausedAsks(cards, pauses).filter(ask => existsSync(showMark(ask.file)));
  return visible(cards, pauses, new Set(shownAnyway.map(ask => ask.file)));
}

export async function readVisibleCards(cards: QueuedRequest[], onPaused?: OnPaused) {
  const pauses: Pauses = new Map(await Promise.all(kindsOf(cards).map(async kind =>
    [kind, await readFile(pauseFile(kind), "utf8").then(parsePause).catch(() => undefined)] as const)));
  const shownAnyway = new Set<string>();
  await Promise.all(pausedAsks(cards, pauses).map(ask => access(showMark(ask.file)).then(() => shownAnyway.add(ask.file), () => {})));
  return visible(cards, pauses, shownAnyway, onPaused);
}

export function pauseNotices(deliver: (sessionId: string, message: string) => Promise<boolean>) {
  const tracked = new Map<string, number>();

  async function notify({ file, kind, sessionId, since }: PausedCard) {
    const marker = file + ".pause-notice";
    const previous = await readFile(marker, "utf8").catch(() => "");
    if (previous === String(since) || tracked.get(file) !== since) return;
    const message = `Passe: Your ${kind} card is queued. Reviews are paused until the user resumes them. The user can answer this card from the queue at any time, and it still needs an answer, also if this session parks or hands over. No need to resubmit. passe card status prints its state.`;
    if (await deliver(sessionId, message).catch(() => false)) {
      await writeFile(marker, String(since)).catch(() => {});
    } else if (tracked.get(file) === since) {
      tracked.delete(file);
    }
  }

  return async (cards: PausedCard[]) => {
    const pending = new Set(cards.map(card => card.file));
    for (const file of tracked.keys()) if (!pending.has(file)) tracked.delete(file);
    await Promise.all(cards.map(async card => {
      if (tracked.get(card.file) === card.since) return;
      tracked.set(card.file, card.since);
      await notify(card);
    }));
  };
}
