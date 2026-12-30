import { mkdirSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

import { atomic } from "./atomic.ts";
import { linked, name, slug, stamped, taskOf } from "./about.ts";
import { bodyOf } from "./front-matter.ts";
import { loadLog, sessionPluginContext } from "./handoff-plugins.ts";
import { bookTitle, parse, type LogPage } from "./log-pages.ts";
import { passEnv } from "./pass-env.ts";
import { logAtDir, logDir, logsDir, roundDir, roundIdOf, roundIds, tasksHome } from "./paths.ts";

export type Leaf = LogPage & { path: string };

export const summaryName = "SUMMARY.md";

export function dir(id: string): string {
  return logDir(id);
}

export function summaryPath(id: string): string {
  return join(dir(id), summaryName);
}

export function logPagePath(id: string, href: string): string {
  return join(dir(id), href);
}

export function idOf(path: string): string | null {
  const holder = path.endsWith(".md") ? dirname(path) : path;
  const id = basename(holder) === "log" ? basename(dirname(holder)) : basename(holder);
  if (!id || id === "at") return null;
  if (dir(id) === holder || join(logsDir(), id) === holder) return id;
  return sameFolder(holder, dir(id)) ? id : null;
}

function sameFolder(one: string, other: string): boolean {
  try {
    return realpathSync(one) === realpathSync(other);
  } catch {
    return false;
  }
}

export function logPages(id: string): Leaf[] {
  const text = read(summaryPath(id));
  const listed = text ? parse(text) : [];
  const out = listed.map((c) => ({ ...c, path: logPagePath(id, c.href) })).filter((c) => there(c.path));
  if (out.length > 0) return out;
  return loose(id);
}

function loose(id: string): Leaf[] {
  let entries: string[];
  try {
    entries = readdirSync(dir(id)).filter((e) => e.endsWith(".md") && e !== summaryName).sort();
  } catch {
    return [];
  }
  return entries.map((e) => ({
    title: bookTitle(read(logPagePath(id, e)) ?? "") ?? e.slice(0, -3),
    href: e,
    depth: 0,
    path: logPagePath(id, e),
  }));
}

export function first(id: string): string | undefined {
  return logPages(id)[0]?.path;
}

export function title(id: string): string | undefined {
  const text = read(summaryPath(id));
  const named = text ? bookTitle(text) : undefined;
  if (named) return named;
  const one = first(id);
  return one ? bookTitle(read(one) ?? "") : undefined;
}

export function expoLog(round = passEnv("TASK_ROUND")): string | undefined {
  if (!round) return undefined;
  try {
    const actual = realpathSync(round);
    const id = roundIdOf(actual);
    if (actual !== realpathSync(roundDir(id)) || !there(join(actual, "accepted.md"))) return undefined;
    return there(dir(id)) ? dir(id) : undefined;
  } catch { return undefined; }
}

export function sessionLog(session: { cwd: string }): string {
  return open(taskOf(session.cwd));
}

export function open(task: string): string {
  if (!linked(task)) throw new Error(`${name(task)} is not a worktree, and a log belongs to a worktree.`);
  const id = claimed(task) ?? roundFor(task) ?? slug(task);
  if (!there(dir(id))) blank(id, name(task));
  claim(task, id);
  return dir(id);
}

export function start(roundId: string, prompt: string): string {
  blank(roundId, heading(prompt), prompt);
  return dir(roundId);
}

export function claimed(task: string): string | undefined {
  try {
    const id = readFileSync(join(logAtDir(), slug(task)), "utf8").trim();
    return id && there(dir(id)) ? id : undefined;
  } catch {
    return undefined;
  }
}

export function taskAt(cwd: string): string | undefined {
  const tree = taskOf(cwd);
  return claimed(tree) ?? roundFor(tree);
}

export function claim(task: string, id: string): void {
  mkdirSync(logAtDir(), { recursive: true });
  atomic(join(logAtDir(), slug(task)), id + "\n");
}

export function roundFor(task: string): string | undefined {
  const ids = roundIds().filter(stamped).sort().reverse();
  for (const id of ids) {
    if (physical(treeOf(id)) === task && there(dir(id))) return id;
  }
  return undefined;
}

export function roundsByTree(): (task: string) => string | undefined {
  let index: Map<string, string> | undefined;
  return (task) => (index ??= treeIndex()).get(task);
}

function treeIndex(): Map<string, string> {
  const reading = roundTreeIndex();
  let step = reading.next();
  while (!step.done) step = reading.next();
  return step.value;
}

export function* roundTreeIndex(): Generator<void, Map<string, string>> {
  const index = new Map<string, string>();
  let ids: string[];
  try { ids = readdirSync(tasksHome()).filter(stamped).sort().reverse(); } catch { return index; }
  for (const id of ids) {
    yield;
    const tree = physical(treeOf(id));
    if (tree && !index.has(tree) && there(dir(id))) index.set(tree, id);
  }
  return index;
}

export function read(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

export function writtenAt(path: string): number {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return 0;
  }
}

export function touchedAt(id: string, parts: Leaf[] = logPages(id)): number {
  let newest = writtenAt(summaryPath(id));
  for (const c of parts) newest = Math.max(newest, writtenAt(c.path));
  return newest;
}

export function save(path: string, text: string): void {
  write(path, text);
}

function write(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text.endsWith("\n") ? text : text + "\n");
}

function blank(id: string, heading: string, prompt?: string): void {
  mkdirSync(dir(id), { recursive: true });
  const log = loadLog();
  if (!log) return;
  const files = log.newLog({ title: heading, ...(prompt?.trim() && { request: prompt.trim() }) }, sessionPluginContext());
  for (const [file, text] of Object.entries(files)) {
    if (!/^[^/\\]+$/.test(file) || file === "." || file === "..") throw new Error(`the log plugin named a file outside the log: ${file}`);
    write(logPagePath(id, file), text);
  }
}

function heading(prompt: string): string {
  const line = bodyOf(prompt).trim().split("\n").find((l) => l.trim()) ?? "";
  const one = line.replace(/^#{1,6}\s+/, "").trim().replace(/\s+/g, " ");
  return one.length > 80 ? one.slice(0, 80).trimEnd() + "…" : one || "a task";
}

export function treeOf(id: string): string | undefined {
  try {
    const at = readFileSync(join(roundDir(id), "worktree"), "utf8").trim();
    return at || undefined;
  } catch {
    return undefined;
  }
}

function physical(path: string | undefined): string | undefined {
  if (!path) return undefined;
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

function there(path: string): boolean {
  try {
    statSync(path);
    return true;
  } catch {
    return false;
  }
}
