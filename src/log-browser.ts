import type { Stats } from "node:fs";
import { lstat, readFile, readdir, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

import { name, slug, stamped } from "./about.ts";
import { keepingOf } from "./archived.ts";
import { bookTitle, parse } from "./log-pages.ts";
import { dir, idOf, summaryPath } from "./log.ts";
import { worktreesRootIfSet } from "./worktree.ts";
import { clip, heading, type Log, type Owner } from "./logs.ts";
import { archivedDir, logAtDir, requestFile, requestOf, roundDir, tasksHome } from "./paths.ts";

export type LogText = { id: string; text: string; why?: string };

async function concurrent<T, R>(items: T[], signal: AbortSignal, work: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  let failed = false;
  let failure: unknown;
  await Promise.all(Array.from({ length: Math.min(8, items.length) }, async () => {
    while (!failed && next < items.length) {
      const index = next++;
      try {
        signal.throwIfAborted();
        out[index] = await work(items[index]);
        signal.throwIfAborted();
      } catch (error) {
        if (!failed) failure = error;
        failed = true;
      }
    }
  }));
  if (failed) throw failure;
  signal.throwIfAborted();
  return out;
}

function reading(signal: AbortSignal) {
  async function checked<T>(work: () => Promise<T>): Promise<T> {
    signal.throwIfAborted();
    const value = await work();
    signal.throwIfAborted();
    return value;
  }
  async function optional<T>(work: () => Promise<T>): Promise<T | undefined> {
    try { return await checked(work); }
    catch (error) {
      signal.throwIfAborted();
      if (["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return undefined;
      throw error;
    }
  }
  async function names(path: string): Promise<string[]> {
    try { return await checked(() => readdir(path)); }
    catch (error) {
      signal.throwIfAborted();
      if (["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return [];
      throw error;
    }
  }
  return {
    checked, optional, names,
    text: (path: string) => checked(() => readFile(path, { encoding: "utf8", signal })),
    softText: (path: string) => optional(() => readFile(path, { encoding: "utf8", signal })),
    info: (path: string) => optional(() => stat(path)),
    directory: async (path: string) => (await optional(() => lstat(path)))?.isDirectory() ?? false,
  };
}

export function logId(id: unknown): id is string {
  return typeof id === "string" && !!id && id !== "." && id !== ".." && !/[/\\\\\0]/.test(id);
}

type Inspect = (path: string) => Promise<Stats | undefined>;
export type LogMemo = <T>(path: string, load: (inspect: Inspect) => Promise<T>) => Promise<T>;

export async function logList(live: Iterable<Owner>, signal: AbortSignal, only?: string, warnings: string[] = [], memo?: LogMemo): Promise<Log[]> {
  if (only !== undefined && !logId(only)) throw new Error("Invalid task ID.");
  const read = reading(signal);
  const remember: LogMemo = memo ?? ((_path, load) => load(read.info));
  const ids = await read.names(tasksHome());
  const bindings = new Map<string, Promise<string | undefined>>();
  const binding = (id: string) => {
    let value = bindings.get(id);
    if (!value) {
      const path = join(roundDir(id), "worktree");
      value = remember(path, async () => (await read.softText(path))?.trim() || undefined);
      bindings.set(id, value);
    }
    return value;
  };
  const owners = new Map<string, Owner>();
  let index: Map<string, string> | undefined;
  for (const owner of live) {
    let id = (await read.softText(join(logAtDir(), slug(owner.task))))?.trim();
    if (id && !(await read.directory(dir(id)))) id = undefined;
    if (!id) {
      if (!index) {
        const rounds = await concurrent(ids.filter(stamped).sort().reverse(), signal, async id => {
          const tree = await binding(id);
          const physical = tree ? await read.optional(() => realpath(tree)) ?? tree : undefined;
          return physical && await read.directory(dir(id)) ? { id, tree: physical } : undefined;
        });
        index = new Map();
        for (const round of rounds) if (round && !index.has(round.tree)) index.set(round.tree, round.id);
      }
      id = index.get(owner.task);
    }
    if (id && !owners.has(id)) owners.set(id, owner);
  }
  const archived = new Map<string, { archived?: true; binnedAt?: number }>();
  const archiveNames = await read.names(archivedDir()).catch(error => {
    signal.throwIfAborted();
    warnings.push(`Could not list archived tasks: ${String(error)}`);
    return [];
  });
  const records = await concurrent(archiveNames.filter(name => name.endsWith(".json")), signal, async name => {
    try {
      const path = join(archivedDir(), name);
      const record = await remember(path, async () => {
        const text = await read.softText(path);
        if (text === undefined) return undefined;
        const kept = keepingOf(JSON.parse(text));
        return kept ? { log: kept.log, binned: kept.binned, archivedAt: kept.archivedAt } : false as const;
      });
      if (record === false) warnings.push(`Invalid archived task ${name}`);
      return record || undefined;
    } catch (error) {
      signal.throwIfAborted();
      warnings.push(`Could not read archived task ${name}`);
      return undefined;
    }
  });
  for (const record of records) {
    const id = record?.log ? idOf(record.log) : null;
    if (!id || !record) continue;
    const kept = archived.get(id) ?? {};
    if (!record.binned) kept.archived = true;
    else kept.binnedAt = Math.max(kept.binnedAt ?? 0, record.archivedAt);
    archived.set(id, kept);
  }
  const found = await concurrent(only ? [only] : ids, signal, async id => {
    const book = await remember(dir(id), async inspect => {
      if (!(await read.directory(dir(id)))) return undefined;
      const summaryInfo = await inspect(summaryPath(id));
      const summary = await read.softText(summaryPath(id));
      let paths = parse(summary ?? "").map(logPage => join(dir(id), logPage.href));
      async function partsOf(paths: string[]) {
        const parts: { path: string; writtenAt: number }[] = [];
        for (const path of paths) {
          const info = await inspect(path);
          if (info?.isFile()) parts.push({ path, writtenAt: info.mtimeMs });
        }
        return parts;
      }
      let parts = await partsOf(paths);
      if (!parts.length) {
        paths = (await read.names(dir(id))).filter(name => name.endsWith(".md") && name !== "SUMMARY.md").sort().map(name => join(dir(id), name));
        parts = await partsOf(paths);
      }
      if (!parts.length) {
        await inspect(requestFile(id));
        parts = await partsOf([requestOf(id)]);
      }
      if (!parts.length) return undefined;
      let title = bookTitle(summary ?? "");
      if (title) title = clip(title);
      else for (const part of parts) {
        title = heading(await read.softText(part.path) ?? "");
        if (title) break;
      }
      return {
        entry: parts[0].path, parts: parts.length, title,
        writtenAt: Math.max(summaryInfo?.mtimeMs ?? 0, ...parts.map(part => part.writtenAt)),
      };
    });
    if (!book) return undefined;
    const owner = owners.get(id);
    const at = owner?.task ?? await binding(id);
    return {
      id, path: dir(id), ...book, text: "",
      task: at ? name(at) : undefined, cwd: at,
      gone: at && !(await read.directory(at)) ? true : undefined,
      session: owner?.sessionId, ...archived.get(id),
    } satisfies Log;
  });
  const books: Log[] = found.filter((book): book is NonNullable<typeof book> => !!book);
  if (books.some(book => !book.cwd)) {
    const root = worktreesRootIfSet();
    const roots = root ? [root] : [];
    const paths = (await concurrent(ids, signal, binding)).filter((path): path is string => !!path);
    for (const root of roots) for (const repo of await read.names(root)) {
      if (!(await read.directory(join(root, repo)))) continue;
      for (const tree of await read.names(join(root, repo))) {
        const path = join(root, repo, tree);
        if (await read.directory(path)) paths.push(path);
      }
    }
    const legacy = new Map<string, string>();
    for (const path of paths) legacy.set(slug(path), path);
    for (const book of books) if (!book.cwd) {
      const at = legacy.get(book.id);
      if (at) { book.cwd = at; book.task = name(at); book.gone = !(await read.directory(at)) || undefined; }
    }
  }
  signal.throwIfAborted();
  return books.sort((a, b) => b.writtenAt - a.writtenAt);
}

export async function logTexts(ids: string[], signal: AbortSignal): Promise<LogText[]> {
  if (ids.length > 16 || ids.some(id => !logId(id))) throw new Error("Invalid log text request.");
  const read = reading(signal);
  return concurrent(ids, signal, async id => {
    try {
      const summary = await read.softText(summaryPath(id));
      let paths = parse(summary ?? "").map(logPage => join(dir(id), logPage.href));
      const parts: string[] = [];
      async function append(paths: string[]) {
        for (const path of paths) {
          parts.push(await read.text(path));
        }
      }
      await append(paths);
      if (!parts.length) {
        paths = (await read.names(dir(id))).filter(name => name.endsWith(".md") && name !== "SUMMARY.md").sort().map(name => join(dir(id), name));
        await append(paths);
      }
      if (!parts.length && (await read.info(requestOf(id)))?.isFile()) await append([requestOf(id)]);
      if (!parts.length) return { id, text: "", why: "This log no longer has readable pages. Reopen Tasks to refresh the list." };
      return { id, text: parts.join("\n\n") };
    } catch (error) {
      signal.throwIfAborted();
      return { id, text: "", why: `Could not read log text: ${error instanceof Error ? error.message : String(error)}` };
    }
  });
}
