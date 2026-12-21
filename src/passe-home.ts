import { existsSync, lstatSync, statSync, symlinkSync } from "node:fs";
import { join } from "node:path";

const homes = new Map<string, string>();

export function passeHome(home: string): string {
  const known = homes.get(home);
  if (known) return known;
  const current = join(home, ".passe");
  const legacy = join(home, ".task");
  if (!lstatSync(current, { throwIfNoEntry: false }) && ["passe.json", "init.ts", "tasks", "rounds", "plugins"].some(name => existsSync(join(legacy, name)))) {
    try {
      symlinkSync(".task", current, "dir");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
        process.stderr.write(`passe: could not link ${current} to ${legacy}. Continuing with ${legacy}. ${String(error)}\n`);
        homes.set(home, legacy);
        return legacy;
      }
    }
  }
  if (lstatSync(current, { throwIfNoEntry: false }) && !statSync(current, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`${current} must point to a directory.`);
  }
  homes.set(home, current);
  return current;
}
