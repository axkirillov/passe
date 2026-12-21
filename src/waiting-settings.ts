import { statSync } from "node:fs";
import { join } from "node:path";

import waitingSchema from "../plugins/waiting/settings.schema.json" with { type: "json" };
import { defaultConfig, loadPassConfig, passConfigFile, type Schedule } from "./passe-config.ts";
import { taskHome } from "./paths.ts";
import { schemaProblems, userSettings } from "./plugin-settings.ts";

export type WaitingSettings = Schedule & { enabled: boolean };

function pluginsDir(): string {
  return join(taskHome(), "plugins");
}

export function waitingSettingsFile(dir = pluginsDir()): string {
  return join(dir, "waiting", "plugin.json");
}

function legacySchedule(): Schedule {
  try { return loadPassConfig().schedule; }
  catch { return defaultConfig.schedule; }
}

export function readWaitingSettings(dir = pluginsDir(), fallback: () => Schedule = legacySchedule): WaitingSettings {
  const settings = userSettings(dir, "waiting");
  if (settings !== undefined) {
    const problems = schemaProblems(waitingSchema, settings);
    if (problems.length > 0) throw new Error(`${waitingSettingsFile(dir)}: ${problems.join(" ")}`);
  }
  const own = (settings ?? {}) as Partial<WaitingSettings>;
  const needsFallback = own.everySeconds === undefined || own.timeoutSeconds === undefined;
  const old = needsFallback ? fallback() : defaultConfig.schedule;
  return {
    enabled: own.enabled !== false,
    everySeconds: own.everySeconds ?? old.everySeconds,
    timeoutSeconds: own.timeoutSeconds ?? old.timeoutSeconds,
  };
}

let cache: { file: string; stamp: number; legacy: number; settings: WaitingSettings } | undefined;

export function waitingSettings(): WaitingSettings {
  const file = waitingSettingsFile();
  const stamp = statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? -1;
  const legacy = statSync(passConfigFile(), { throwIfNoEntry: false })?.mtimeMs ?? -1;
  if (cache?.file === file && cache.stamp === stamp && cache.legacy === legacy) return cache.settings;
  let settings: WaitingSettings;
  try { settings = readWaitingSettings(); }
  catch (error) {
    process.stderr.write(`passe: ${error instanceof Error ? error.message : String(error)} Waiting stays on with its default checks.\n`);
    settings = { enabled: true, ...legacySchedule() };
  }
  cache = { file, stamp, legacy, settings };
  return settings;
}
