import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { askOf } from "./ask.ts";
import { cards } from "./cards.ts";
import type { PendingStart, WakeCondition } from "./plugin-api.ts";

type CardWake = { card: string; server: number };

function cardWake(value: unknown): CardWake | undefined {
  const data = value as Partial<CardWake> | null;
  if (typeof data?.card !== "string" || !askOf(data.card) || typeof data.server !== "number" || !Number.isSafeInteger(data.server) || data.server <= 0) return;
  return { card: data.card, server: data.server };
}

export function pendingCard(sessionId: string) {
  for (const ticket of cards()) {
    const ask = askOf(ticket.source);
    if (ask?.sessionId === sessionId && existsSync(ask.file + ".persistent")) return { card: ask.file, server: ticket.pid };
  }
}

export function cardServer(record: PendingStart) {
  const wake = cardWake(record.wake);
  return wake && askOf(wake.card)?.sessionId === record.sessionId ? wake.server : undefined;
}

export function cardOwner(records: PendingStart[], file: string) {
  return records.find(record => record.sessionId === askOf(file)?.sessionId && cardWake(record.wake)?.card === file);
}

export function recordAnswer(file: string, text: string) {
  const path = file + ".outcome";
  writeFileSync(path + ".tmp", text);
  renameSync(path + ".tmp", path);
}

function outcome(record: PendingStart) {
  const wake = cardWake(record.wake);
  if (!wake || askOf(wake.card)?.sessionId !== record.sessionId) return "The card owner changed. Check the outcome before retrying.";
  try { return readFileSync(wake.card + ".outcome", "utf8"); } catch {}
  try { process.kill(wake.server, 0); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ESRCH") return "The card closed unexpectedly. Check the outcome before retrying.";
  }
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
};
