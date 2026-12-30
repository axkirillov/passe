import { readFileSync } from "node:fs";
import { join } from "node:path";

import { validHarnessId } from "./harness-models.ts";
import { taskHome } from "./paths.ts";
import { themeName } from "./themes.ts";

export type Schedule = { everySeconds: number; timeoutSeconds: number };
export type PassConfig = { worktreeBranchPrefix: string; schedule: Schedule; handoffLimit: number; archivedCheckoutDays: number; taskArtifactDays: number; theme: string; cardKeymap: "vim" | "standard"; harnesses?: string[]; tabs?: string[] };

export const defaultConfig: PassConfig = {
  schedule: { everySeconds: 60, timeoutSeconds: 30 },
  handoffLimit: 200_000,
  archivedCheckoutDays: 14,
  worktreeBranchPrefix: "feat/",
  taskArtifactDays: 0,
  theme: "macchiato",
  cardKeymap: "vim",
};

export function passConfigFile(): string {
  return join(taskHome(), "passe.json");
}

export function loadPassConfig(file = passConfigFile()): PassConfig {
  let text: string;
  try { text = readFileSync(file, "utf8"); }
  catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return defaultConfig;
    throw e;
  }
  try { return parsePassConfig(JSON.parse(text)); }
  catch (e) { throw new Error(`${file}: ${e instanceof Error ? e.message : String(e)}`); }
}

export function parsePassConfig(input: unknown): PassConfig {
  if (!isRecord(input)) throw new Error("expected an object.");
  if ("vm" in input || "machines" in input || "route" in input) throw new Error("install the machines plugin and move machines and route to plugins/machines/plugin.json.");
  const unknown = Object.keys(input).filter((key) => !["worktreeBranchPrefix", "schedule", "handoffLimit", "archivedCheckoutDays", "taskArtifactDays", "mergeMethod", "theme", "cardKeymap", "jira", "harnesses", "tabs"].includes(key));
  if (unknown.length) throw new Error(`unknown field ${unknown[0]}.`);
  const { harnesses, cardKeymap = defaultConfig.cardKeymap } = input;
  if (cardKeymap !== "vim" && cardKeymap !== "standard") throw new Error("cardKeymap must be vim or standard.");
  if (harnesses !== undefined && (!Array.isArray(harnesses) || !harnesses.every(validHarnessId) || new Set(harnesses).size !== harnesses.length)) throw new Error("harnesses must be a list of distinct harness IDs.");
  const tabs = tabsOrderOf(input.tabs);
  const { worktreeBranchPrefix = defaultConfig.worktreeBranchPrefix } = input;
  if (typeof worktreeBranchPrefix !== "string" || (worktreeBranchPrefix && !/^[a-zA-Z0-9_][a-zA-Z0-9_-]*(?:\/[a-zA-Z0-9_][a-zA-Z0-9_-]*)*\/?$/.test(worktreeBranchPrefix))) {
    throw new Error("worktreeBranchPrefix must be empty or a branch prefix like feature/ or work-.");
  }
  return {
    ...(harnesses && { harnesses }),
    ...(tabs && { tabs }),
    worktreeBranchPrefix,
    schedule: scheduleOf(input.schedule),
    handoffLimit: handoffLimitOf(input.handoffLimit),
    archivedCheckoutDays: daysOf(input.archivedCheckoutDays, "archivedCheckoutDays", "archived checkouts"),
    taskArtifactDays: daysOf(input.taskArtifactDays, "taskArtifactDays", "task artifacts"),
    theme: themeOf(input.theme),
    cardKeymap,
  };
}

export function passConfigProblems(text: string): { text: string }[] {
  try {
    parsePassConfig(JSON.parse(text));
    return [];
  } catch (e) {
    return [{ text: `The file is not valid settings for passe: ${e instanceof Error ? e.message : String(e)}` }];
  }
}

function themeOf(value: unknown): string {
  if (value === undefined) return defaultConfig.theme;
  if (typeof value !== "string" || !themeName.test(value)) throw new Error("theme must be the name of a file in ~/.passe/themes, without .yaml.");
  return value;
}

function scheduleOf(value: unknown): Schedule {
  if (value === undefined) return defaultConfig.schedule;
  if (!isRecord(value)) throw new Error("schedule must be an object.");
  const odd = Object.keys(value).filter((key) => key !== "everySeconds" && key !== "timeoutSeconds");
  if (odd.length) throw new Error(`unknown field schedule.${odd[0]}.`);
  return {
    everySeconds: seconds(value.everySeconds, "schedule.everySeconds", defaultConfig.schedule.everySeconds),
    timeoutSeconds: seconds(value.timeoutSeconds, "schedule.timeoutSeconds", defaultConfig.schedule.timeoutSeconds),
  };
}

function handoffLimitOf(value: unknown): number {
  if (value === undefined) return defaultConfig.handoffLimit;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    throw new Error("handoffLimit must be a whole number of tokens, at least 1.");
  }
  return value;
}

function daysOf(value: unknown, name: "archivedCheckoutDays" | "taskArtifactDays", kept: string): number {
  if (value === undefined) return defaultConfig[name];
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${name} must be a whole number of days, or 0 to keep ${kept}.`);
  }
  return value;
}

function seconds(value: unknown, name: string, fallback: number): number {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 1) throw new Error(`${name} must be a number of seconds, at least 1.`);
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function tabsOrderOf(value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || !value.every((id) => typeof id === "string" && /^[a-z][a-z0-9-]*$/.test(id)) || new Set(value).size !== value.length) {
    throw new Error("tabs must be a list of distinct tab IDs.");
  }
  return value;
}
