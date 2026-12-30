import { existsSync, readFileSync, readdirSync, renameSync, rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";

import { queueCard } from "./card-queue.ts";
import { cards } from "./cards.ts";

const renamed = [[".pause", ".queue"], [".show-while-paused", ".show-while-queueing"], [".pause-notice", ".queue-notice"]] as const;

const names = (dir: string): string[] => {
  try { return readdirSync(dir); } catch { return []; }
};

function newName(name: string): string | undefined {
  const [from, to] = renamed.find(([suffix]) => name.endsWith(suffix)) ?? [];
  return from && to && name.slice(0, -from.length) + to;
}

export function migratePauses(taskHome: string): string[] {
  const problems: string[] = [];
  for (const folder of names(taskHome).filter(name => name.endsWith("-asks"))) {
    const dir = join(taskHome, folder);
    for (const name of names(dir)) {
      const next = newName(name);
      if (!next || existsSync(join(dir, next))) continue;
      try { renameSync(join(dir, name), join(dir, next)); }
      catch (e) { problems.push(`${join(dir, name)}: ${e instanceof Error ? e.message : String(e)}`); }
    }
  }
  return problems;
}

function wasOn(file: string): boolean {
  try {
    const queue = JSON.parse(readFileSync(file, "utf8"));
    return typeof queue?.since === "number" && typeof queue.ended !== "number";
  } catch {
    return false;
  }
}

export function migrateQueues(taskHome: string): string[] {
  const problems: string[] = [];
  for (const folder of names(taskHome).filter(name => name.endsWith("-asks"))) {
    const dir = join(taskHome, folder);
    const mode = join(dir, ".queue");
    try {
      if (wasOn(mode)) {
        for (const { source } of cards()) {
          if (source && basename(dirname(source)) === folder && !existsSync(source + ".show-while-queueing")) queueCard(source);
        }
      }
      rmSync(mode, { force: true });
      for (const name of names(dir)) if (name.endsWith(".show-while-queueing")) rmSync(join(dir, name), { force: true });
    } catch (e) {
      problems.push(`${mode}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return problems;
}
