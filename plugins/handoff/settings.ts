import { readFileSync } from "node:fs";

export type Settings = {
  start: string[];
  continue: string[];
  linkedSlack: string;
  done: string;
  transcripts: string;
  note: string;
  request: string[];
};

const lists = ["start", "continue", "request"] as const;
const texts = ["linkedSlack", "done", "transcripts", "note"] as const;

export const defaults: Settings = JSON.parse(readFileSync(new URL("defaults.json", import.meta.url), "utf8"));

export function settingsOf(value: unknown, base: Settings = defaults): Settings {
  if (value === undefined) return base;
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("plugin.json must be an object.");
  const settings = { ...base };
  for (const [key, val] of Object.entries(value)) {
    if ((lists as readonly string[]).includes(key)) {
      if (!Array.isArray(val) || !val.every((line) => typeof line === "string")) throw new Error(`${key} must be a list of sentences.`);
      settings[key as typeof lists[number]] = val;
    } else if ((texts as readonly string[]).includes(key)) {
      if (typeof val !== "string") throw new Error(`${key} must be a string.`);
      settings[key as typeof texts[number]] = val;
    } else throw new Error(`unknown handoff setting ${key}.`);
  }
  return settings;
}

export function settingsFrom(file: string | URL = new URL("plugin.json", import.meta.url)): Settings {
  let text: string;
  try { text = readFileSync(file, "utf8"); }
  catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return defaults;
    throw e;
  }
  try { return settingsOf(JSON.parse(text)); }
  catch (e) { throw new Error(`${file}: ${e instanceof Error ? e.message : String(e)}`); }
}

export function fill(template: string, values: Record<string, string | undefined>): string | undefined {
  let missing = false;
  const filled = template.replace(/\{(\w+)\}/g, (whole, name: string) => {
    if (!(name in values)) return whole;
    const value = values[name];
    if (value === undefined || value === "") missing = true;
    return value ?? "";
  });
  return missing ? undefined : filled;
}
