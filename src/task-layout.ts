import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

import { conversationsDir, logAtDir, logDir, logsDir, requestFile, roundDir, taskRounds, workflowDir } from "./paths.ts";

export function settleLayout(): string[] {
  const problems: string[] = [];
  const attempt = (what: string, step: () => void) => {
    try { step(); } catch (e) { problems.push(`${what}: ${e instanceof Error ? e.message : String(e)}`); }
  };
  attempt("at", () => moveIn(join(logsDir(), "at"), logAtDir()));
  for (const id of realFolders(taskRounds())) attempt(`round ${id}`, () => moveRound(id));
  for (const id of realFolders(logsDir())) {
    if (id === "at") continue;
    attempt(`log ${id}`, () => moveLog(id));
  }
  return problems;
}

function moveRound(id: string): void {
  const round = roundDir(id);
  if (!moveIn(join(taskRounds(), id), round)) return;
  const accepted = join(round, "accepted.md");
  if (isFile(accepted) && !existsSync(requestFile(id))) {
    renameSync(accepted, requestFile(id));
    symlinkSync(relative(round, requestFile(id)), accepted);
  }
  repoint(id);
}

function moveLog(id: string): void {
  const log = logDir(id);
  if (!moveIn(join(logsDir(), id), log)) return;
  moveIn(join(log, ".sessions"), conversationsDir(id));
  moveIn(join(log, ".workflow"), workflowDir(id));
  repoint(id);
}

function repoint(id: string): void {
  const file = join(roundDir(id), "workflow-state.json");
  if (!isFile(file)) return;
  const run = JSON.parse(readFileSync(file, "utf8")) as { round?: string; log?: string };
  const round = roundDir(id);
  const log = run.log === join(logsDir(), id) && existsSync(logDir(id)) ? logDir(id) : run.log;
  if (run.round === round && run.log === log) return;
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, JSON.stringify({ ...run, round, log }, null, 2) + "\n");
  renameSync(temporary, file);
}

function moveIn(from: string, to: string): boolean {
  if (!isFolder(from) || existsSync(to)) return false;
  mkdirSync(join(to, ".."), { recursive: true });
  try { renameSync(from, to); }
  catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return false; throw e; }
  symlinkSync(relative(join(from, ".."), to), from);
  return true;
}

function realFolders(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  } catch {
    return [];
  }
}

function isFolder(path: string): boolean {
  try { return lstatSync(path).isDirectory(); } catch { return false; }
}

function isFile(path: string): boolean {
  try { return lstatSync(path).isFile(); } catch { return false; }
}
