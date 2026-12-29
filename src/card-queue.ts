import { existsSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { access, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { askOf, asksDir, type Ask } from "./ask.ts";
import type { QueuedRequest } from "./plugin-api.ts";

type Queue = { since: number; ended?: number };

const queueFile = (kind: string) => join(asksDir(kind), ".queue");
const showSuffix = ".show-while-queueing";
const showMark = (file: string) => file + showSuffix;
const validTime = (at: unknown): at is number => typeof at === "number" && Number.isSafeInteger(at) && at > 0;

function parseQueue(text: string): Queue | undefined {
  const { since, ended } = JSON.parse(text) ?? {};
  if (!validTime(since)) return undefined;
  return { since, ...(validTime(ended) && { ended }) };
}

function readQueue(kind: string): Queue | undefined {
  try { return parseQueue(readFileSync(queueFile(kind), "utf8")); } catch { return undefined; }
}

function writeQueue(kind: string, queue: Queue) {
  const file = queueFile(kind);
  const temp = file + "." + process.pid;
  writeFileSync(temp, JSON.stringify(queue));
  renameSync(temp, file);
}

const active = (queue: Queue | undefined): queue is Queue => !!queue && queue.ended === undefined;

export function showWhileQueueing(file: string) {
  writeFileSync(showMark(file), "");
}

export function isQueueing(kind: string): boolean {
  return active(readQueue(kind));
}

export function queueCard(file: string) {
  const ask = askOf(file);
  if (!ask || !isQueueing(ask.kind)) throw new Error("The queue is off, so this card stays open.");
  rmSync(showMark(ask.file), { force: true });
}

function hideWaitingCards(kind: string) {
  const dir = asksDir(kind);
  for (const name of readdirSync(dir)) if (name.endsWith(showSuffix)) rmSync(join(dir, name), { force: true });
}

export function startQueue(kind: string, now = Date.now()) {
  if (isQueueing(kind)) return;
  hideWaitingCards(kind);
  writeQueue(kind, { since: now });
}

export function stopQueue(kind: string, now = Date.now()) {
  const queue = readQueue(kind);
  if (active(queue)) writeQueue(kind, { ...queue, ended: now });
}

type Queues = Map<string, Queue | undefined>;

const kindsOf = (cards: QueuedRequest[]) => [...new Set(cards.flatMap(card => askOf(card.source)?.kind ?? []))];

export type QueuedCard = Ask & { since: number };
export type OnQueued = (cards: QueuedCard[]) => void;

const queuedAsks = (cards: QueuedRequest[], queues: Queues) =>
  cards.flatMap(card => askOf(card.source) ?? []).filter(ask => active(queues.get(ask.kind)));

function visible(cards: QueuedRequest[], queues: Queues, shownAnyway: Set<string>, onQueued?: OnQueued) {
  const hidden: QueuedCard[] = [];
  const shown = cards.flatMap(card => {
    const ask = askOf(card.source);
    const queue = ask && queues.get(ask.kind);
    if (!ask || !queue) return [card];
    if (queue.ended !== undefined) return queue.ended <= card.at ? [card] : [{ ...card, at: queue.ended, askedAt: card.at }];
    if (shownAnyway.has(ask.file)) return [card];
    hidden.push({ ...ask, since: queue.since });
    return [];
  });
  onQueued?.(hidden);
  return shown;
}

export function visibleCards(cards: QueuedRequest[]) {
  const queues: Queues = new Map(kindsOf(cards).map(kind => [kind, readQueue(kind)]));
  const shownAnyway = queuedAsks(cards, queues).filter(ask => existsSync(showMark(ask.file)));
  return visible(cards, queues, new Set(shownAnyway.map(ask => ask.file)));
}

export async function readVisibleCards(cards: QueuedRequest[], onQueued?: OnQueued) {
  const queues: Queues = new Map(await Promise.all(kindsOf(cards).map(async kind =>
    [kind, await readFile(queueFile(kind), "utf8").then(parseQueue).catch(() => undefined)] as const)));
  const shownAnyway = new Set<string>();
  await Promise.all(queuedAsks(cards, queues).map(ask => access(showMark(ask.file)).then(() => shownAnyway.add(ask.file), () => {})));
  return visible(cards, queues, shownAnyway, onQueued);
}

export function queueNotices(deliver: (sessionId: string, message: string) => Promise<boolean>) {
  const tracked = new Map<string, number>();

  async function notify({ file, kind, sessionId, since }: QueuedCard) {
    const marker = file + ".queue-notice";
    const previous = await readFile(marker, "utf8").catch(() => "");
    if (previous === String(since) || tracked.get(file) !== since) return;
    const message = `Passe: Your ${kind} card is queued. Cards of this kind stay in the queue until the user turns it off. The user can answer this card from the queue at any time, and it still needs an answer, also if this session parks or hands over. No need to resubmit. passe card status prints its state.`;
    if (await deliver(sessionId, message).catch(() => false)) {
      await writeFile(marker, String(since)).catch(() => {});
    } else if (tracked.get(file) === since) {
      tracked.delete(file);
    }
  }

  return async (cards: QueuedCard[]) => {
    const pending = new Set(cards.map(card => card.file));
    for (const file of tracked.keys()) if (!pending.has(file)) tracked.delete(file);
    await Promise.all(cards.map(async card => {
      if (tracked.get(card.file) === card.since) return;
      tracked.set(card.file, card.since);
      await notify(card);
    }));
  };
}
