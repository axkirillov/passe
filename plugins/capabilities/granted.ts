import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

function fileOf(taskHome: string, task: string): string {
  return join(taskHome, "tasks", task, "capabilities.json");
}

export function granted(taskHome: string, task: string): string[] {
  let text: string;
  try { text = readFileSync(fileOf(taskHome, task), "utf8"); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const names: unknown = JSON.parse(text);
  if (!Array.isArray(names) || names.some(name => typeof name !== "string")) throw new Error(`${fileOf(taskHome, task)} must be a list of names.`);
  return names;
}

export function grantedAt(taskHome: string, task: string): number {
  return statSync(fileOf(taskHome, task)).mtimeMs;
}

export function grant(taskHome: string, task: string, name: string): void {
  save(taskHome, task, [...new Set([...granted(taskHome, task), name])]);
}

export function revoke(taskHome: string, task: string, name: string): void {
  save(taskHome, task, granted(taskHome, task).filter(one => one !== name));
}

function save(taskHome: string, task: string, names: readonly string[]): void {
  const file = fileOf(taskHome, task);
  if (!names.length) return rmSync(file, { force: true });
  mkdirSync(dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}`;
  writeFileSync(temporary, JSON.stringify(names) + "\n");
  renameSync(temporary, file);
}
