import { lstatSync, readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, sep } from "node:path";

import { name, slug } from "./about.ts";
import { records as archivedRows } from "./archived.ts";
import { bookTitle, parse } from "./log-pages.ts";
import { claimed, dir, idOf, roundTreeIndex, summaryPath, treeOf } from "./log.ts";
import { logDir, tasksHome } from "./paths.ts";
import { worktreeSpellings } from "./worktree.ts";
import { workSlice } from "./work-slice.ts";

export type Owner = { sessionId: string; task: string };

type BookFile = { writtenAt: number; changedAt: number; size: number; text: string | undefined };
let bookFiles = new Map<string, BookFile>();
let nextListing = 0;
let cachedListing = 0;

export type Log = {
  id: string;
  path: string;
  entry?: string;
  parts: number;
  title?: string;
  task?: string;
  cwd?: string;
  gone?: boolean;
  session?: string;
  archived?: true;
  binnedAt?: number;
  writtenAt: number;
  text: string;
};

export function logs(live: Iterable<Owner> = [], beat?: () => void): Log[] {
  const listing = readLogs(live);
  let read = 0;
  for (;;) {
    if (read++ % 20 === 0) beat?.();
    const step = listing.next();
    if (step.done) return step.value;
  }
}

export async function logsSliced(live: Iterable<Owner>, pause: () => Promise<void>, beat?: () => void): Promise<Log[]> {
  const checkpoint = workSlice(pause, beat);
  const listing = readLogs(live);
  for (;;) {
    await checkpoint();
    const step = listing.next();
    if (step.done) return step.value;
  }
}

function* readLogs(live: Iterable<Owner>): Generator<void, Log[]> {
  const listing = ++nextListing;
  const fresh = new Map<string, BookFile>();
  const on = new Map<string, Owner>();
  let roundOf: Map<string, string> | undefined;
  for (const owner of live) {
    yield;
    let id = claimed(owner.task);
    if (!id) {
      roundOf ??= yield* roundTreeIndex();
      id = roundOf.get(owner.task);
    }
    if (id && !on.has(id)) on.set(id, owner);
  }
  const shelved = yield* shelvedByTask();
  const out: Log[] = [];
  let trees: Map<string, string> | undefined;

  for (const id of ids()) {
    yield;
    if (!there(logDir(id))) continue;
    const summary = bookFile(summaryPath(id), fresh);
    let parts = yield* readParts(parse(summary?.text ?? "").map(logPage => join(dir(id), logPage.href)), fresh);
    if (parts.length === 0) {
      let paths: string[] = [];
      try {
        paths = readdirSync(dir(id)).filter(name => name.endsWith(".md") && name !== "SUMMARY.md").sort().map(name => join(dir(id), name));
      } catch {}
      parts = yield* readParts(paths, fresh);
    }
    if (parts.length === 0) continue;
    const text = parts.map(part => part.text ?? "").join("\n\n");
    const named = bookTitle(summary?.text ?? "");
    const owner = on.get(id);
    const kept = shelved.get(id);
    let at = owner?.task ?? treeOf(id);
    if (!at) {
      trees ??= yield* slugged();
      at = trees.get(id);
    }
    out.push({
      id,
      path: dir(id),
      entry: parts[0]?.path,
      parts: parts.length,
      title: named ? clip(named) : heading(text),
      task: at ? name(at) : undefined,
      cwd: at,
      gone: at && !there(at) ? true : undefined,
      session: owner?.sessionId,
      ...(kept?.archived ? { archived: true as const } : {}),
      ...(kept?.binnedAt ? { binnedAt: kept.binnedAt } : {}),
      writtenAt: Math.max(summary?.writtenAt ?? 0, ...parts.map(part => part.writtenAt)),
      text,
    });
  }
  if (listing > cachedListing) {
    bookFiles = fresh;
    cachedListing = listing;
  }
  return out.sort((a, b) => b.writtenAt - a.writtenAt);
}

function* readParts(paths: string[], fresh: Map<string, BookFile>): Generator<void, (BookFile & { path: string })[]> {
  const parts: (BookFile & { path: string })[] = [];
  for (const path of paths) {
    yield;
    const file = bookFile(path, fresh);
    if (file) parts.push({ path, ...file });
  }
  return parts;
}

function* shelvedByTask(): Generator<void, Map<string, { archived?: true; binnedAt?: number }>> {
  const out = new Map<string, { archived?: true; binnedAt?: number }>();
  for (const record of archivedRows()) {
    yield;
    const id = record?.log ? idOf(record.log) : null;
    if (!id || !record) continue;
    const kept = out.get(id) ?? {};
    if (!record.binned) kept.archived = true;
    else kept.binnedAt = Math.max(kept.binnedAt ?? 0, record.archivedAt);
    out.set(id, kept);
  }
  return out;
}

function ids(): string[] {
  try {
    return readdirSync(tasksHome());
  } catch {
    return [];
  }
}

function* slugged(): Generator<void, Map<string, string>> {
  const out = new Map<string, string>();
  const knownRoots = worktreeSpellings();
  for (const path of trees(knownRoots)) {
    yield;
    if (path) for (const spelling of spellings(path, knownRoots)) out.set(slug(spelling), spelling);
  }
  return out;
}

function* trees(knownRoots: string[]): Generator<string | undefined> {
  for (const id of ids()) yield treeOf(id);
  for (const root of knownRoots) {
    for (const repo of within(root)) {
      yield;
      for (const tree of within(join(root, repo))) yield join(root, repo, tree);
    }
  }
}

function within(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  } catch {
    return [];
  }
}

function spellings(path: string, [named, real]: string[]): string[] {
  if (!real || real === named) return [path];
  if (path.startsWith(named + sep)) return [path, real + path.slice(named.length)];
  if (path.startsWith(real + sep)) return [path, named + path.slice(real.length)];
  return [path];
}

function whole(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

function bookFile(path: string, fresh: Map<string, BookFile>): BookFile | undefined {
  try {
    const { mtimeMs, ctimeMs, size } = statSync(path);
    const known = bookFiles.get(path);
    if (known && known.writtenAt === mtimeMs && known.changedAt === ctimeMs && known.size === size) {
      fresh.set(path, known);
      return known;
    }
    const file = { writtenAt: mtimeMs, changedAt: ctimeMs, size, text: whole(path) };
    if (file.text !== undefined) fresh.set(path, file);
    return file;
  } catch {
    return undefined;
  }
}

function there(path: string): boolean {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
}

export function heading(text: string): string | undefined {
  for (const line of text.split("\n")) {
    const hashed = /^#{1,6}\s+(\S.*?)\s*$/.exec(line);
    if (hashed) return clip(hashed[1]);
  }
  return undefined;
}

export function clip(text: string): string {
  const one = text.trim().replace(/\s+/g, " ");
  return one.length > 160 ? one.slice(0, 160) + "…" : one;
}
