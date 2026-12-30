import { randomUUID } from "node:crypto";
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export type InboxItem = { id: string; text: string; addedAt: number; editedAt?: number };
export type Store = {
  list(): InboxItem[];
  add(text: string, at: number): InboxItem;
  remove(id: string, keepEdited?: boolean): boolean;
  rewrite(id: string, text: string): boolean;
};

export function atomic(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, text, { flag: "wx", mode: 0o600 });
    renameSync(temporary, file);
  } finally { rmSync(temporary, { force: true }); }
}
