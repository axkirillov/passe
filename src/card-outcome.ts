import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

import { askOf } from "./ask.ts";
import { taskHome } from "./paths.ts";

export type CardRecord = { cwd?: string; declinedText?: string; server?: number; code?: number };

export const closedUnanswered = "The card closed without an answer. Check whether the request went through before you ask again.\n";
export const startWithinMs = 30_000;

const recordFile = (file: string) => `${file}.persistent`;
const outcomeFile = (file: string) => `${file}.outcome`;
const newsDir = () => join(taskHome(), "card-news");
const newsFile = (file: string) => join(newsDir(), `${basename(dirname(file))}~${basename(file)}`);

function replace(path: string, text: string): void {
  const scratch = `${path}.${process.pid}.tmp`;
  writeFileSync(scratch, text);
  renameSync(scratch, path);
}

export function isPersistent(file: string): boolean {
  return existsSync(recordFile(file));
}

export function readCardRecord(file: string): CardRecord {
  try { return JSON.parse(readFileSync(recordFile(file), "utf8")) as CardRecord; } catch { return {}; }
}

export function writeCardRecord(file: string, record: CardRecord): void {
  replace(recordFile(file), JSON.stringify(record));
}

export function readOutcome(file: string): string | undefined {
  try { return readFileSync(outcomeFile(file), "utf8"); } catch { return undefined; }
}

export function outcomeAt(file: string): number | undefined {
  try { return statSync(outcomeFile(file)).mtimeMs; } catch { return undefined; }
}

export function recordOutcome(file: string, text: string, code = 0): string {
  const known = readOutcome(file);
  if (known !== undefined) return known;
  const record = readCardRecord(file);
  if (record.cwd !== undefined) {
    writeCardRecord(file, { ...record, code });
    addNews(file);
  }
  replace(outcomeFile(file), text);
  return text;
}

export function closeUnanswered(file: string): string {
  return recordOutcome(file, closedUnanswered, 1);
}

export function serverGone(pid: number): boolean {
  try { process.kill(pid, 0); return false; }
  catch (error) { return (error as NodeJS.ErrnoException).code === "ESRCH"; }
}

function neverStarted(file: string, now: number): boolean {
  try { return now - statSync(recordFile(file)).mtimeMs > startWithinMs; } catch { return false; }
}

export function settledOutcome(file: string, server = readCardRecord(file).server, now = Date.now()): string | undefined {
  const gone = server === undefined ? neverStarted(file, now) : serverGone(server);
  return readOutcome(file) ?? (gone ? closeUnanswered(file) : undefined);
}

export function addNews(file: string): void {
  mkdirSync(newsDir(), { recursive: true });
  writeFileSync(newsFile(file), "");
}

export function isNews(file: string): boolean {
  return existsSync(newsFile(file));
}

export function cardNews(): string[] {
  let names: string[];
  try { names = readdirSync(newsDir()); } catch { return []; }
  return names.flatMap(name => askOf(join(taskHome(), name.replace("~", "/")))?.file ?? []);
}

export function told(files: readonly string[]): void {
  for (const file of files) rmSync(newsFile(file), { force: true });
}

export async function tellingWith<T extends { ok: boolean }>(files: readonly string[], launch: () => Promise<T>): Promise<T> {
  const news = files.filter(isNews);
  told(news);
  let delivered = false;
  try {
    const result = await launch();
    delivered = result.ok;
    return result;
  } finally {
    if (!delivered) news.forEach(addNews);
  }
}
