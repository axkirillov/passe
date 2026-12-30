import { closeSync, constants, mkdirSync, openSync, watch, type FSWatcher, type Stats } from "node:fs";
import { lstat, stat } from "node:fs/promises";
import { basename, join, relative, sep } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { logId, logList, logTexts, type LogMemo } from "./log-browser.ts";
import type { Owner } from "./logs.ts";
import { archivedDir, logDir, taskHome, tasksHome } from "./paths.ts";

export type LogMatches = { hits: string[][]; unreadable: number };
type Inputs = Record<string, string>;
type Entry = { inputs: string; value: string };

export function taskIndexPath(): string {
  return join(taskHome(), "cache", "tasks-v1.sqlite");
}

function openIndex(file: string): DatabaseSync {
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
  mkdirSync(join(taskHome(), "cache"), { recursive: true, mode: 0o700 });
  if (file !== ":memory:") closeSync(openSync(file, constants.O_CREAT | constants.O_RDWR | constants.O_NOFOLLOW, 0o600));
  const db = new DatabaseSync(file);
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS metadata (path TEXT PRIMARY KEY, inputs TEXT NOT NULL, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS bodies (path TEXT PRIMARY KEY, folded TEXT NOT NULL);
    `);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

function transaction(db: DatabaseSync, run: () => void) {
  db.exec("BEGIN IMMEDIATE");
  try {
    run();
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

async function info(path: string, key: string): Promise<Stats | undefined> {
  try { return await (path === key && basename(key) === "log" ? lstat(path) : stat(path)); }
  catch (error) {
    if (["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return undefined;
    throw error;
  }
}

function stamp(file: Stats | undefined): string {
  return file ? [file.dev, file.ino, file.size, file.mtimeMs, file.ctimeMs].join("/") : "";
}

async function unchanged(key: string, inputs: Inputs): Promise<boolean> {
  for (const [path, saved] of Object.entries(inputs)) {
    if (stamp(await info(path, key)) !== saved) return false;
  }
  return true;
}

function changes(root: string, recursive: boolean) {
  let watcher: FSWatcher | undefined;
  let dirty = new Set<string>();
  let through = 0;
  function reset() {
    through = 0;
    watcher?.close();
    watcher = undefined;
  }
  return {
    close: reset,
    take(force: boolean) {
      if (!watcher && (!recursive || process.platform === "darwin")) {
        try {
          watcher = watch(root, { persistent: false, recursive }, (_event, file) => {
            if (!file) reset();
            else dirty.add(file.split(sep)[0]);
          });
          watcher.on("error", reset);
        } catch { reset(); }
      }
      const changed = dirty;
      dirty = new Set();
      const full = force || !watcher || Date.now() >= through;
      if (full && watcher) through = Date.now() + 60_000;
      return (path: string) => full || changed.has(relative(root, path).split(sep)[0]);
    },
  };
}

async function list(db: DatabaseSync, owners: Owner[], signal: AbortSignal, only: string | undefined, warnings: string[], verify: (path: string) => boolean) {
  const stored = new Set(only ? [] : db.prepare("SELECT path FROM metadata").all().map(row => String(row.path)));
  const lookup = db.prepare("SELECT inputs, value FROM metadata WHERE path = ?");
  const changed = new Map<string, Entry>();
  const remember: LogMemo = async (key, load) => {
    const saved = lookup.get(key) as Entry | undefined;
    if (saved) {
      stored.add(key);
      if (!verify(key) || await unchanged(key, JSON.parse(saved.inputs))) {
        const value = JSON.parse(saved.value) ?? undefined;
        stored.delete(key);
        return value;
      }
    }
    const inputs: Inputs = {};
    async function inspect(path: string) {
      const file = await info(path, key);
      inputs[path] = stamp(file);
      return file;
    }
    await inspect(key);
    const value = await load(inspect);
    stored.delete(key);
    changed.set(key, { inputs: JSON.stringify(inputs), value: JSON.stringify(value ?? null) });
    return value;
  };
  const books = await logList(owners, signal, only, warnings, remember);
  if (changed.size || stored.size) transaction(db, () => {
    const drop = db.prepare("DELETE FROM metadata WHERE path = ?");
    const clear = db.prepare("DELETE FROM bodies WHERE path = ?");
    const save = db.prepare("INSERT OR REPLACE INTO metadata VALUES (?, ?, ?)");
    for (const path of stored) {
      drop.run(path);
      clear.run(path);
    }
    for (const [path, entry] of changed) {
      clear.run(path);
      save.run(path, entry.inputs, entry.value);
    }
  });
  return books;
}

async function matches(db: DatabaseSync | undefined, ids: string[], terms: string[], signal: AbortSignal): Promise<LogMatches> {
  const hits: string[][] = terms.map(() => []);
  const allowed = new Map(ids.map(id => [logDir(id), id]));
  const known = new Set(db?.prepare("SELECT path FROM bodies").all().map(row => String(row.path)));
  const missing = ids.filter(id => !known.has(logDir(id)));
  const save = db?.prepare("INSERT OR REPLACE INTO bodies VALUES (?, ?)");
  let unreadable = 0;
  for (let at = 0; at < missing.length; at += 16) {
    const batch = await logTexts(missing.slice(at, at + 16), signal);
    const read = batch.filter(book => !book.why);
    unreadable += batch.length - read.length;
    if (db && save) transaction(db, () => {
      for (const { id, text } of read) save.run(logDir(id), text.toLowerCase());
    });
    else for (const { id, text } of read) {
      const folded = text.toLowerCase();
      terms.forEach((term, i) => { if (folded.includes(term)) hits[i].push(id); });
    }
  }
  if (db) {
    const find = db.prepare("SELECT path FROM bodies WHERE instr(folded, ?) > 0");
    terms.forEach((term, i) => {
      for (const row of find.all(term)) {
        const id = allowed.get(String(row.path));
        if (id) hits[i].push(id);
      }
    });
  }
  return { hits, unreadable };
}

export function taskIndex(signal: AbortSignal, file = taskIndexPath()) {
  const tasks = changes(tasksHome(), true);
  const archives = changes(archivedDir(), false);
  let db: DatabaseSync | undefined;
  let pending = Promise.resolve();
  let searching: AbortController | undefined;
  let indexed = false;
  function close() {
    tasks.close();
    archives.close();
    db?.close();
    db = undefined;
    indexed = false;
  }
  function queued<T>(work: (store?: DatabaseSync) => Promise<T>, current = signal): Promise<T> {
    const run = pending.then(async () => {
      current.throwIfAborted();
      try {
        db ??= openIndex(file);
        return await work(db);
      } catch {
        current.throwIfAborted();
        close();
        return work();
      }
    });
    pending = run.then(() => {}, () => {});
    return run;
  }
  return {
    close,
    list(owners: Owner[], only?: string, force = false, warnings: string[] = []) {
      return queued(async store => {
        warnings.length = 0;
        if (!store) return logList(owners, signal, only, warnings);
        if (only) return list(store, owners, signal, only, warnings, () => true);
        const task = tasks.take(force);
        const archive = archives.take(force);
        const books = await list(store, owners, signal, only, warnings, path => path.startsWith(archivedDir() + sep) ? archive(path) : task(path));
        indexed = true;
        return books;
      });
    },
    cancelSearch() { searching?.abort(); },
    matches(ids: string[], terms: string[]) {
      if (!ids.every(logId)) throw new Error("Invalid task ID.");
      const controller = new AbortController();
      searching = controller;
      const current = AbortSignal.any([signal, controller.signal]);
      return queued(store => matches(indexed ? store : undefined, ids, terms, current), current).finally(() => {
        if (searching === controller) searching = undefined;
      });
    },
  };
}
