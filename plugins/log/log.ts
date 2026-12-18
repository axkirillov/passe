import { readFileSync } from "node:fs";

import type { LogPlugin, NewLog, TaskLog } from "../../src/handoff-api.ts";

export type Page = { title: string; file: string; text?: string };
export type Settings = { summary: string; pages: Page[]; prompt: string[]; beforeLeaving: string };

export const defaults: Settings = JSON.parse(readFileSync(new URL("defaults.json", import.meta.url), "utf8"));

function pageOf(value: unknown): Page {
  const { title, file, text, ...rest } = (value ?? {}) as Record<string, unknown>;
  if (Object.keys(rest).length) throw new Error(`a page does not take ${Object.keys(rest).join(", ")}.`);
  if (typeof title !== "string" || !title.trim()) throw new Error("every page needs a title.");
  if (typeof file !== "string" || !/^[^/\\]+\.md$/.test(file)) throw new Error("every page needs a file name ending in .md, with no folder.");
  if (text !== undefined && typeof text !== "string") throw new Error("a page's text must be a string.");
  return { title, file, ...(text !== undefined && { text }) };
}

export function settingsOf(value: unknown, base: Settings = defaults): Settings {
  if (value === undefined) return base;
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("plugin.json must be an object.");
  const settings = { ...base };
  for (const [key, val] of Object.entries(value)) {
    if (key === "pages") {
      if (!Array.isArray(val)) throw new Error("pages must be a list.");
      settings.pages = val.map(pageOf);
    } else if (key === "prompt") {
      if (!Array.isArray(val) || !val.every((line) => typeof line === "string")) throw new Error("prompt must be a list of sentences.");
      settings.prompt = val;
    } else if (key === "summary" || key === "beforeLeaving") {
      if (typeof val !== "string") throw new Error(`${key} must be a string.`);
      settings[key] = val;
    } else throw new Error(`unknown log setting ${key}.`);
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

function fill(template: string, values: Record<string, string | undefined>): string {
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => name in values ? values[name] ?? "" : whole);
}

export function newLogFrom(settings: Settings, task: NewLog): Record<string, string> {
  const files: Record<string, string> = {};
  if (settings.summary) {
    files[settings.summary] = [`# ${task.title}`, "", ...settings.pages.map((page) => `- [${page.title}](${page.file})`), ""].join("\n");
  }
  for (const page of settings.pages) {
    const body = page.text ? fill(page.text, { request: task.request, title: task.title }).trim() : "";
    files[page.file] = `# ${page.title}\n${body ? `\n${body}\n` : ""}`;
  }
  return files;
}

export function promptFrom(settings: Settings, log: TaskLog): string {
  return settings.prompt.map((line) => fill(line, { log: log.dir, artifacts: log.artifacts }).trim()).filter(Boolean).join(" ");
}

export const logPlugin: LogPlugin = {
  version: 1,
  id: "log",
  newLog: (task) => newLogFrom(settingsFrom(), task),
  prompt: (log) => promptFrom(settingsFrom(), log),
  beforeLeaving: () => settingsFrom().beforeLeaving,
};
