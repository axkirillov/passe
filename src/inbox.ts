import { randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

import type { InboxItem } from "./inbox-item.ts";
import { inboxDir } from "./paths.ts";
import { lockFolder } from "./folder-lock.ts";
import { atomic } from "./atomic.ts";

export { titleOf, type InboxItem } from "./inbox-item.ts";

const idShape = /^[0-9]{8}-[0-9]{6}-[0-9a-f]{8}$/;

export function list(dir = inboxDir()): InboxItem[] {
  if (!existsSync(dir)) return [];
  const items: InboxItem[] = [];
  for (const name of readdirSync(dir)) {
    if (!name.endsWith(".json")) continue;
    const item = read(name.slice(0, -5), dir);
    if (item) items.push(item);
  }
  return items.sort((a, b) => b.addedAt - a.addedAt || b.id.localeCompare(a.id));
}

export function read(id: string, dir = inboxDir()): InboxItem | undefined {
  if (!idShape.test(id)) return undefined;
  try {
    const said = JSON.parse(readFileSync(join(dir, `${id}.json`), "utf8"));
    if (typeof said.text !== "string" || typeof said.addedAt !== "number") return undefined;
    return { id, text: said.text, addedAt: said.addedAt, ...(typeof said.editedAt === "number" ? { editedAt: said.editedAt } : {}) };
  } catch {
    return undefined;
  }
}

export function add(text: string, dir = inboxDir(), now = new Date()): InboxItem {
  const body = text.trim();
  if (!body) throw new Error("an inbox item needs some text.");
  const item: InboxItem = { id: `${stampOf(now)}-${randomUUID().slice(0, 8)}`, text: body, addedAt: now.getTime() };
  write(item, dir);
  return item;
}

export function reserveItem(id: string, dir = inboxDir()) {
  const missing = () => new Error(`there is no inbox item ${id}.`);
  if (!idShape.test(id) || !existsSync(dir)) throw missing();
  const release = lockFolder(dir, `.${id}.lock`, "An operation on this inbox item");
  const item = read(id, dir);
  if (!item) {
    release();
    throw missing();
  }
  return {
    item,
    release,
    consume() {
      try { rmSync(join(dir, `${id}.json`)); }
      finally { release(); }
    },
  };
}

export function edit(id: string, text: string, dir = inboxDir(), now = Date.now()): InboxItem {
  const body = text.trim();
  if (!body) throw new Error("an inbox item needs some text.");
  const reserved = reserveItem(id, dir);
  try {
    const item = { ...reserved.item, text: body, editedAt: now };
    write(item, dir);
    return item;
  } finally { reserved.release(); }
}

export function rewrite(id: string, text: string, dir = inboxDir()): boolean {
  if (!read(id, dir)) return false;
  const reserved = reserveItem(id, dir);
  try {
    write({ ...reserved.item, text }, dir);
    return true;
  } finally { reserved.release(); }
}

export function remove(id: string, dir = inboxDir(), keepEdited = false): boolean {
  if (!read(id, dir)) return false;
  const reserved = reserveItem(id, dir);
  if (keepEdited && reserved.item.editedAt !== undefined) {
    reserved.release();
    return false;
  }
  reserved.consume();
  return true;
}

function write(item: InboxItem, dir: string): void {
  const { id, ...stored } = item;
  atomic(join(dir, `${id}.json`), JSON.stringify(stored, null, 2) + "\n");
}

export function stampOf(at: Date): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${at.getFullYear()}${two(at.getMonth() + 1)}${two(at.getDate())}-${two(at.getHours())}${two(at.getMinutes())}${two(at.getSeconds())}`;
}
