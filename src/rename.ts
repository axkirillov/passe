import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { slug } from "./about.ts";
import { requestSource } from "./request-source.ts";
import { taskHome } from "./paths.ts";

export type Renamed = { ok: true; named?: string } | { ok: false; why: string };

export const longest = 60;

export function tidy(name: string): string {
  return name
    .replace(/[\p{Cc}\p{Cf}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, longest)
    .trim();
}

function dir(task: string): string {
  return join(requestSource()?.history?.tasksDir() ?? join(taskHome(), "names"), slug(task));
}

function file(task: string): string {
  return join(dir(task), "name");
}

export function nameOf(task: string): string | undefined {
  try {
    return tidy(readFileSync(file(task), "utf8")) || undefined;
  } catch {
    return undefined;
  }
}

export function rename(task: string, name: string): string | undefined {
  const wanted = tidy(name);
  if (!wanted) {
    try {
      rmSync(file(task));
    } catch {
    }
    return undefined;
  }
  mkdirSync(dir(task), { recursive: true });
  try {
    writeFileSync(join(dir(task), "task"), task + "\n");
  } catch {}
  writeFileSync(file(task), wanted + "\n");
  return wanted;
}

export function carry(from: string, to: string): void {
  if (from === to) return;
  const name = nameOf(from);
  if (name !== undefined) rename(to, name);
}
