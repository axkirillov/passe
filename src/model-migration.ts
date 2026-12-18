import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import { tilde } from "./about.ts";
import type { HarnessSettings } from "./harness-plugins.ts";
import { settingsFileOf } from "./plugin-settings.ts";

type Settings = Record<string, unknown>;

function record(value: unknown): value is Settings {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function readSettings(file: string): Settings {
  if (!existsSync(file)) return {};
  const value: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (!record(value)) throw new Error(`${tilde(file)} must hold an object.`);
  return value;
}

function write(file: string, value: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, JSON.stringify(value, null, 2) + "\n");
  renameSync(temporary, file);
}

function backupOf(file: string): string {
  let backup = `${file}.migrated`;
  for (let n = 2; existsSync(backup); n++) backup = `${file}.migrated-${n}`;
  return backup;
}

export function migrateModels(file: string, pluginsDir: string, owners: readonly HarnessSettings[]): string[] {
  if (!existsSync(file)) return [];
  const old: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (!record(old) || !Array.isArray(old.models)) return [];
  const notes: string[] = [];
  const defaults = record(old.defaults) ? old.defaults : {};
  const writes: [string, Settings][] = [];
  const agents = [...new Set(old.models.flatMap((model) => record(model) && typeof model.agent === "string" ? [model.agent] : []))];
  for (const agent of new Set([...agents, ...Object.keys(defaults).filter((key) => key !== "task" && key !== "fixer")])) {
    const owner = owners.find((one) => one.id === agent);
    const target = owner?.file ?? settingsFileOf(pluginsDir, agent);
    const settings = readSettings(target);
    if (settings.models !== undefined || settings.default !== undefined) {
      notes.push(`${tilde(target)} already has models, so the ${agent} models in ${tilde(file)} were not moved.`);
      continue;
    }
    const models = old.models.filter((model) => record(model) && model.agent === agent).map((model) => {
      const { agent: _, ...rest } = model as Settings;
      return rest;
    });
    writes.push([target, { ...settings, models, ...(typeof defaults[agent] === "string" && { default: defaults[agent] }) }]);
    if (!owner) notes.push(`No ${agent} harness is installed; its models went to ${tilde(target)}.`);
  }
  if (typeof defaults.task === "string") {
    const target = settingsFileOf(pluginsDir, "compose");
    const settings = readSettings(target);
    if (settings.task === undefined) writes.push([target, { ...settings, task: defaults.task }]);
  }
  if (record(old.expo)) {
    const target = settingsFileOf(pluginsDir, "expo");
    const settings = readSettings(target);
    if (settings.agent === undefined && settings.spec === undefined && settings.effort === undefined) writes.push([target, { ...settings, ...old.expo }]);
  }
  for (const [target, settings] of writes) write(target, settings);
  const backup = backupOf(file);
  renameSync(file, backup);
  if (old.aliases !== undefined) write(file, { aliases: old.aliases });
  notes.push(`Moved models out of ${tilde(file)}; the old file is ${tilde(backup)}.`);
  return notes;
}
