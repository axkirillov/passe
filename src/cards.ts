import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { readFile, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { performance } from "node:perf_hooks";

import type { QueuedRequest as Waiting } from "./plugin-api.ts";

import { closeUnanswered, isPersistent } from "./card-outcome.ts";
import { taskHome } from "./paths.ts";

export type CardTicket = { file: string; url: string; pid: number; since: number; session?: string; task: string };

const ticketPattern = /^(\d+)-(\d+)\.json$/;

export function cardsDir(): string {
  return join(taskHome(), "cards");
}

export function cardName(url: string | null | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" || parsed.hostname !== "127.0.0.1" || !parsed.port || parsed.pathname !== "/") return undefined;
    const name = parsed.searchParams.get("card");
    return name && ticketPattern.test(name) ? name : undefined;
  } catch {
    return undefined;
  }
}

export function enterCard(file: string, address: string, task: string, session?: string, pid = process.pid, since = Date.now()): () => void {
  const dir = cardsDir();
  mkdirSync(dir, { recursive: true });
  const name = `${since}-${pid}.json`;
  const ticket = join(dir, name);
  const url = new URL(address);
  url.searchParams.set("card", name);
  const body: CardTicket = { file, url: url.href, pid, since, task, ...(session ? { session } : {}) };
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

const aliveForMs = 2_000;

export function recentlyAlive(check = isAlive, now: () => number = () => performance.now(), forMs = aliveForMs): (pid: number) => boolean {
  const seen = new Map<number, number>();
  let swept = now();
  return pid => {
    const at = now();
    if (at - swept >= forMs) {
      for (const [known, checkedAt] of seen) if (at - checkedAt >= forMs) seen.delete(known);
      swept = at;
    }
    if (seen.has(pid) && at - seen.get(pid)! < forMs) return true;
    if (!check(pid)) {
      seen.delete(pid);
      return false;
    }
    seen.set(pid, at);
    return true;
  };
}

const serverAlive = recentlyAlive();

function waitingOf(name: string, text: string): Waiting | undefined {
  try {
    const ticket = JSON.parse(text) as Partial<CardTicket>;
    if (typeof ticket.file !== "string" || typeof ticket.pid !== "number" || typeof ticket.since !== "number" || typeof ticket.task !== "string") return undefined;
    if (typeof ticket.url !== "string" || cardName(ticket.url) !== name) return undefined;
    return {
      name,
      at: ticket.since,
      pid: ticket.pid,
      rank: "normal",
      source: ticket.file,
      task: ticket.task,
      url: ticket.url,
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
      try { closeDead(name, readFileSync(file, "utf8")); } catch {}
      rmSync(file, { force: true });
      continue;
    }
    let entry: Waiting | undefined;
    try { entry = waitingOf(name, readFileSync(file, "utf8")); } catch {}
    if (entry) out.push(entry);
  }
  return inOrder(out);
}

const tickets = new Map<string, Waiting>();

export async function readCards(alive = serverAlive): Promise<Waiting[]> {
  let names: string[];
  try { names = await readdir(cardsDir()); } catch { return []; }
  const present = new Set(names);
  for (const name of tickets.keys()) if (!present.has(name)) tickets.delete(name);
  const read = await Promise.all(names.map(async (name) => {
    const match = ticketPattern.exec(name);
    if (!match) return undefined;
    const file = join(cardsDir(), name);
    if (!alive(Number(match[2]))) {
      tickets.delete(name);
      await readFile(file, "utf8").then(text => closeDead(name, text)).catch(() => {});
      await rm(file, { force: true });
      return undefined;
    }
    const known = tickets.get(name);
    if (known) return known;
    try {
      const ticket = waitingOf(name, await readFile(file, "utf8"));
      if (ticket) tickets.set(name, ticket);
      return ticket;
    } catch { return undefined; }
  }));
  return inOrder(read.filter((entry): entry is Waiting => entry !== undefined));
}

function closeDead(name: string, text: string): void {
  const file = waitingOf(name, text)?.source;
  if (file && isPersistent(file)) closeUnanswered(file);
}

const answerFile = (file: string) => `${file}.answer`;

export function closeCard(file: string, edited?: string): void {
  const pending = answerFile(file) + ".tmp";
  writeFileSync(pending, JSON.stringify({ edited }));
  renameSync(pending, answerFile(file));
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

export function takeAnswer(file: string): { edited?: string } | undefined {
  try {
    const answer = JSON.parse(readFileSync(answerFile(file), "utf8"));
    rmSync(answerFile(file));
    return answer;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return undefined;
  }
}
