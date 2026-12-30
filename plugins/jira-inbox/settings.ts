import { readFileSync } from "node:fs";
import { join } from "node:path";

export type Settings = { keepEdited: boolean; everySeconds: number; site: string; jql: string; flaggedJql: string; sprintJql: string; firstJql: string };
const defaults: Settings = JSON.parse(readFileSync(new URL("defaults.json", import.meta.url), "utf8"));

function optionalJson(file: string | URL): unknown {
  try { return JSON.parse(readFileSync(file, "utf8")); }
  catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw new Error(`${file}: ${e instanceof Error ? e.message : e}`);
  }
}

export function settingsOf(value: unknown, base = defaults): Settings | false {
  if (value === false) return false;
  if (value === undefined) return base;
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("expected Jira inbox settings or false.");
  const settings = { ...base };
  for (const [key, val] of Object.entries(value)) {
    if (key === "keepEdited") {
      if (typeof val !== "boolean") throw new Error("keepEdited must be a boolean.");
      settings.keepEdited = val;
    } else if (key === "everySeconds") {
      if (typeof val !== "number" || !Number.isFinite(val) || val < 1) throw new Error("everySeconds must be at least 1.");
      settings.everySeconds = val;
    } else if (key === "site" || key === "jql" || key === "flaggedJql" || key === "firstJql" || key === "sprintJql") {
      if (typeof val !== "string" || !val.trim()) throw new Error(`${key} must be a nonempty string.`);
      settings[key] = val.trim();
    } else throw new Error(`unknown Jira inbox setting ${key}.`);
  }
  return settings;
}

export function settingsFor(taskHome: string, file: string | URL = new URL("plugin.json", import.meta.url)): Settings | false {
  const legacy = optionalJson(join(taskHome, "passe.json")) as { jira?: unknown } | null | undefined;
  const base = settingsOf(legacy?.jira);
  return base && settingsOf(optionalJson(file), base);
}
