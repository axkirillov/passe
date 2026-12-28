import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { askOf } from "./ask.ts";
import { bodyOf } from "./front-matter.ts";
import { cardNews, isNews, isPersistent, readCardRecord, settledOutcome } from "./card-outcome.ts";
import { pausedUntil, visibleCards } from "./card-pause.ts";
import { cards } from "./cards.ts";
import { taskHome } from "./paths.ts";
import type { PendingStart, WakeCondition } from "./plugin-api.ts";
import { readRecord } from "./session-record.ts";

type CardWake = { card: string; server: number };
export type CardHolder = { sessionId: string; recordId?: string };

function cardWake(value: unknown): CardWake | undefined {
  const data = value as Partial<CardWake> | null;
  if (typeof data?.card !== "string" || !askOf(data.card) || typeof data.server !== "number" || !Number.isSafeInteger(data.server) || data.server <= 0) return;
  return { card: data.card, server: data.server };
}

function sessionLine({ sessionId, recordId }: CardHolder): Set<string> {
  const ids = new Set([sessionId]);
  const seen = new Set<string>();
  for (let id = recordId; id && !seen.has(id);) {
    seen.add(id);
    const record = readRecord(id);
    if (record?.harnessId) ids.add(record.harnessId);
    id = record?.previous;
  }
  return ids;
}

export function holdsCard(holder: CardHolder, file: string): boolean {
  const asker = askOf(file)?.sessionId;
  return asker !== undefined && (asker === holder.sessionId || sessionLine(holder).has(asker));
}

export function pendingCard(sessionId: string, recordId?: string): CardWake | undefined {
  const line = sessionLine({ sessionId, recordId });
  for (const ticket of cards()) {
    const ask = askOf(ticket.source);
    if (ask && line.has(ask.sessionId) && isPersistent(ask.file)) return { card: ask.file, server: ticket.pid };
  }
}

export function cardServer(record: PendingStart) {
  const wake = cardWake(record.wake);
  return wake && holdsCard(record, wake.card) ? wake.server : undefined;
}

export function cardOwner<T extends CardHolder>(records: readonly T[], file: string): T | undefined {
  return records.find(record => record.sessionId === askOf(file)?.sessionId) ?? records.find(record => holdsCard(record, file));
}

export function closeCardsOf(holder: CardHolder): void {
  const line = sessionLine(holder);
  for (const ticket of cards()) {
    const ask = askOf(ticket.source);
    if (!ask || !line.has(ask.sessionId) || !isPersistent(ask.file)) continue;
    try { process.kill(ticket.pid, "SIGTERM"); } catch {}
  }
}

export type CardState = { file: string; kind: string; title: string; news: boolean } & (
  | { state: "queued"; until: number }
  | { state: "waiting" }
  | { state: "working" }
  | { state: "settled"; outcome: string }
);

function titleOf(file: string): string {
  try { return bodyOf(readFileSync(file, "utf8")).trimStart().split(/\r?\n/, 1)[0]!.replace(/^#+\s+/, "").slice(0, 160); }
  catch { return ""; }
}

function persistentFiles(): string[] {
  let folders: string[];
  try { folders = readdirSync(taskHome()).filter(name => name.endsWith("-asks")); } catch { return []; }
  return folders.flatMap(folder => {
    try { return readdirSync(join(taskHome(), folder)).filter(name => name.endsWith(".persistent")).map(name => join(taskHome(), folder, name.slice(0, -".persistent".length))); }
    catch { return []; }
  });
}

export function cardsOf(holder: CardHolder): CardState[] {
  const line = sessionLine(holder);
  const mine = persistentFiles().flatMap(file => askOf(file) ?? []).filter(ask => line.has(ask.sessionId));
  if (!mine.length) return [];
  const open = cards();
  const visible = new Set(visibleCards(open).map(ticket => ticket.name));
  return mine.map(({ file, kind }): CardState => {
    const card = { file, kind, title: titleOf(file), news: isNews(file) };
    const ticket = open.find(one => one.source === file);
    if (ticket) {
      const until = visible.has(ticket.name) ? undefined : pausedUntil(kind);
      return until ? { ...card, state: "queued", until } : { ...card, state: "waiting" };
    }
    const server = readCardRecord(file).server;
    if (server === undefined && existsSync(file + ".working")) return { ...card, state: "working" };
    const outcome = settledOutcome(file, server);
    return outcome === undefined ? { ...card, state: "working" } : { ...card, news: isNews(file), state: "settled", outcome };
  }).sort((a, b) => a.file.split("/").at(-1)!.localeCompare(b.file.split("/").at(-1)!));
}

export function cardLine(card: CardState): string {
  const name = `${card.kind} card${card.title ? ` “${card.title}”` : ""}`;
  if (card.state === "queued") return `${name}: queued until ${new Date(card.until).toString()}. It returns on its own and still needs an answer.`;
  if (card.state === "waiting") return `${name}: on screen, waiting for an answer.`;
  if (card.state === "working") return `${name}: answered; its result is not in yet.`;
  return `${name}: ${card.outcome.trim()}`;
}

export function cardReport(holder: CardHolder, except?: unknown): { text: string; files: string[] } {
  const wake = cardWake(except);
  const own = wake?.card;
  const shown = cardsOf(holder).filter(card => card.file !== own && (card.state !== "settled" || card.news));
  const files = shown.filter(card => card.state === "settled").map(card => card.file);
  if (wake && settledOutcome(wake.card, wake.server) !== undefined) files.push(wake.card);
  if (!shown.length) return { text: "", files };
  return { text: ["Cards this work has asked the user. Do not ask again for a card that is still open. `passe card status` prints them with their current state.", ...shown.map(card => `- ${cardLine(card)}`)].join("\n"), files };
}

function outcome(record: PendingStart) {
  const wake = cardWake(record.wake);
  if (!wake || !holdsCard(record, wake.card)) return "The card owner changed. Check the outcome before retrying.";
  return settledOutcome(wake.card, wake.server);
}

function answeredMeanwhile(record: PendingStart): boolean {
  const own = cardWake(record.wake)?.card;
  return cardNews().some(file => file !== own && holdsCard(record, file) && settledOutcome(file) !== undefined);
}

function label(record: PendingStart) {
  return askOf(cardWake(record.wake)?.card)?.kind + " card";
}

export const cardCondition: WakeCondition = {
  matches: value => !!cardWake(value),
  status: record => outcome(record) === undefined ? "waiting" : "ready",
  row: record => record.readyAt === undefined ? `waiting for your answer on the ${label(record)}` : `ready to wake after the ${label(record)}`,
  why: record => `the ${label(record)} closed`,
  stopped: record => `is parked. Answering the ${label(record)} starts the next session.`,
  message: record => `\n\nResult of the ${label(record)}:\n${outcome(record) ?? "The card is still open."}`,
  immediate: true,
  interrupts: answeredMeanwhile,
};
