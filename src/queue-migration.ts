import { existsSync, readdirSync, renameSync } from "node:fs";
import { join } from "node:path";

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
