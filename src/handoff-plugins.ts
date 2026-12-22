import { existsSync } from "node:fs";
import { join } from "node:path";

import type { HandoffPlugin, LogPlugin, SessionPluginContext } from "./plugin-api.ts";
import { pluginsDir } from "./plugins.ts";
import { pluginFolders } from "./init-script.ts";
import { requireModule } from "./plugin-modules.ts";
import { taskHome } from "./paths.ts";

const idPattern = /^[a-z][a-z0-9-]*$/;

function loadOne<T extends { version: 1; id: string }>(file: string, name: string, functions: readonly string[], dir: string): T | undefined {
  let found: { folder: string; plugin: T } | undefined;
  const { folders, generation } = pluginFolders(dir);
  for (const { name: folder, dir: pluginDir } of folders) {
    const path = join(pluginDir, file);
    if (!existsSync(path)) continue;
    const plugin = requireModule(generation, path)[name] as T | undefined;
    const valid = plugin?.version === 1 && typeof plugin.id === "string" && idPattern.test(plugin.id)
      && functions.every((f) => typeof (plugin as Record<string, unknown>)[f] === "function");
    if (!valid) throw new Error(`${path}: expected a version 1 ${name} with ${functions.join(", ")}.`);
    if (found) throw new Error(`Both ${found.folder} and ${folder} provide ${name}; remove one of them.`);
    found = { folder, plugin };
  }
  return found?.plugin;
}

export function loadHandoff(dir = pluginsDir()): HandoffPlugin | undefined {
  return loadOne<HandoffPlugin>("handoff.ts", "handoffPlugin", ["prompt", "request"], dir);
}

export function loadLog(dir = pluginsDir()): LogPlugin | undefined {
  return loadOne<LogPlugin>("log.ts", "logPlugin", ["newLog", "prompt", "beforeLeaving"], dir);
}

export function sessionPluginContext(): SessionPluginContext {
  return { taskHome: taskHome() };
}

export const noHandoffPlugin = "Handing off needs a handoff plugin. Install one with `passe plugin install axkirillov/passe/plugins/handoff`.";

export function leaveLines(dir = pluginsDir()): string[] {
  const before = loadLog(dir)?.beforeLeaving(sessionPluginContext()).trim();
  return before ? [before] : [];
}

export function handoffRequest(dir = pluginsDir()): string | undefined {
  const handoff = loadHandoff(dir);
  if (!handoff) return undefined;
  const passe = sessionPluginContext();
  const before = loadLog(dir)?.beforeLeaving(passe).trim() ?? "";
  return handoff.request(before, passe).trim() || undefined;
}
