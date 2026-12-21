import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { readFile, readdir, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { createTwoFilesPatch, structuredPatch } from "diff";
import type { Waiting } from "@axkirillov/relay-contract/queue";

import { taskHome } from "./paths.ts";

export type CardTicket = { file: string; pid: number; since: number; session?: string; task: string };

const ticketPattern = /^(\d+)-(\d+)\.json$/;

export const unchangedAnswer = "no changes — the human accepted the document as written\n";

export function cardsDir(): string {
  return join(taskHome(), "cards");
}

function pageDir(): string {
  return typeof __dirname === "string" ? __dirname : dirname(fileURLToPath(import.meta.url));
}

export function cardUrl(name: string): string {
  const url = pathToFileURL(join(pageDir(), "card.html"));
  url.searchParams.set("card", name);
  return url.href;
}

export function cardName(url: string | null | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "file:" && parsed.pathname.endsWith("/card.html") ? parsed.searchParams.get("card") ?? undefined : undefined;
  } catch {
    return undefined;
  }
}

export function enterCard(file: string, task: string, session?: string, pid = process.pid, since = Date.now()): () => void {
  const dir = cardsDir();
  mkdirSync(dir, { recursive: true });
  const ticket = join(dir, `${since}-${pid}.json`);
  const body: CardTicket = { file, pid, since, task, ...(session ? { session } : {}) };
  writeFileSync(ticket, JSON.stringify(body));
  return () => rmSync(ticket, { force: true });
}

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
};

function waitingOf(name: string, text: string): Waiting | undefined {
  try {
    const ticket = JSON.parse(text) as Partial<CardTicket>;
    if (typeof ticket.file !== "string" || typeof ticket.pid !== "number" || typeof ticket.since !== "number" || typeof ticket.task !== "string") return undefined;
    return {
      name,
      at: ticket.since,
      pid: ticket.pid,
      rank: "normal",
      source: ticket.file,
      task: ticket.task,
      url: cardUrl(name),
      ...(typeof ticket.session === "string" ? { session: ticket.session } : {}),
    };
  } catch {
    return undefined;
  }
}

function inOrder(waiting: Waiting[]): Waiting[] {
  return waiting.sort((a, b) => a.at - b.at || a.pid - b.pid);
}

export function cards(alive = isAlive): Waiting[] {
  let names: string[];
  try { names = readdirSync(cardsDir()); } catch { return []; }
  const out: Waiting[] = [];
  for (const name of names) {
    const match = ticketPattern.exec(name);
    if (!match) continue;
    const file = join(cardsDir(), name);
    if (!alive(Number(match[2]))) {
      rmSync(file, { force: true });
      continue;
    }
    let entry: Waiting | undefined;
    try { entry = waitingOf(name, readFileSync(file, "utf8")); } catch {}
    if (entry) out.push(entry);
  }
  return inOrder(out);
}

export async function readCards(alive = isAlive): Promise<Waiting[]> {
  let names: string[];
  try { names = await readdir(cardsDir()); } catch { return []; }
  const read = await Promise.all(names.map(async (name) => {
    const match = ticketPattern.exec(name);
    if (!match) return undefined;
    const file = join(cardsDir(), name);
    if (!alive(Number(match[2]))) {
      await rm(file, { force: true });
      return undefined;
    }
    try { return waitingOf(name, await readFile(file, "utf8")); } catch { return undefined; }
  }));
  return inOrder(read.filter((entry): entry is Waiting => entry !== undefined));
}

export function cardText(name: string): string | undefined {
  try {
    const ticket = JSON.parse(readFileSync(join(cardsDir(), name), "utf8")) as Partial<CardTicket>;
    return typeof ticket.file === "string" ? readFileSync(ticket.file, "utf8") : undefined;
  } catch {
    return undefined;
  }
}

const answerFile = (file: string) => `${file}.answer`;

export function answerText(file: string, edited: string | undefined, label = file): string {
  let sent = "";
  try { sent = readFileSync(file, "utf8"); } catch {}
  if (edited === undefined || structuredPatch(label, label, sent, edited).hunks.length === 0) return unchangedAnswer;
  return createTwoFilesPatch(label, label, sent, edited).replace(/^=+\n/m, "");
}

export function closeCard(file: string, edited?: string): void {
  writeFileSync(answerFile(file), answerText(file, edited));
  let names: string[] = [];
  try { names = readdirSync(cardsDir()); } catch {}
  for (const name of names) {
    if (!ticketPattern.test(name)) continue;
    const ticket = join(cardsDir(), name);
    try {
      if ((JSON.parse(readFileSync(ticket, "utf8")) as Partial<CardTicket>).file === file) rmSync(ticket, { force: true });
    } catch {}
  }
}

export function takeAnswer(file: string): string | undefined {
  try {
    const text = readFileSync(answerFile(file), "utf8");
    rmSync(answerFile(file));
    return text;
  } catch {
    return undefined;
  }
}
