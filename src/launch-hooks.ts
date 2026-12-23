import { existsSync } from "node:fs";
import { join } from "node:path";

import { pluginFolders } from "./init-script.ts";
import { taskHome } from "./paths.ts";
import { requireModule } from "./plugin-modules.ts";
import { pluginSettings, pluginsDir } from "./plugins.ts";
import type { LaunchAddition, LaunchHook, LaunchingSession } from "./plugin-api.ts";

export type LoadedLaunchHook = LaunchHook & { plugin: string; settings(): unknown };
export type LaunchAdditions = { flags: string[]; settings: Record<string, unknown>[] };

const hookFile = "launch.ts";

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function launchHooks(dir = pluginsDir(), warn: (line: string) => void = console.error): LoadedLaunchHook[] {
  const hooks: LoadedLaunchHook[] = [];
  const { folders, generation } = pluginFolders(dir);
  for (const { name: plugin, dir: folder, settings } of folders) {
    const file = join(folder, hookFile);
    if (!existsSync(file)) continue;
    try {
      const { sessionLaunch } = requireModule(generation, file);
      if (typeof sessionLaunch !== "function") throw new Error(`${hookFile} needs a sessionLaunch function.`);
      hooks.push({ plugin, sessionLaunch, settings: () => settings === undefined ? pluginSettings(folder) : settings });
    } catch (e) {
      warn(`passe: plugin ${plugin}: ${message(e)}`);
    }
  }
  return hooks;
}

export function additionOf(value: unknown): Required<LaunchAddition> {
  if (value === undefined) return { flags: [], settings: {} };
  if (value instanceof Promise) {
    void value.catch(() => {});
    throw new Error("sessionLaunch must not be async.");
  }
  if (!isObject(value)) throw new Error("sessionLaunch must return { flags?, settings? } or undefined.");
  const { flags = [], settings = {} } = value;
  if (!Array.isArray(flags) || flags.some(flag => typeof flag !== "string" || !flag)) throw new Error("sessionLaunch's flags must be a list of words.");
  if (!isObject(settings)) throw new Error("sessionLaunch's settings must be an object.");
  return { flags, settings };
}

export function launchAdditions(session: LaunchingSession, dir = pluginsDir(), warn: (line: string) => void = console.error): LaunchAdditions {
  const all: LaunchAdditions = { flags: [], settings: [] };
  for (const hook of launchHooks(dir, warn)) {
    try {
      const { flags, settings } = additionOf(hook.sessionLaunch({ ...session }, { taskHome: taskHome(), settings: hook.settings() }));
      all.flags.push(...flags);
      if (Object.keys(settings).length) all.settings.push(settings);
    } catch (e) {
      warn(`passe: plugin ${hook.plugin}: ${message(e)}`);
    }
  }
  return all;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
