import { existsSync } from "node:fs";
import { join } from "node:path";

import type { ExpoPlugin } from "./plugin-api.ts";
import { pluginsDir } from "./plugins.ts";
import { pluginFolders } from "./init-script.ts";
import { requireModule } from "./plugin-modules.ts";

export type LoadedExpo = { plugin: ExpoPlugin; from: string };

export function loadExpo(dir = pluginsDir()): LoadedExpo {
  let found: { name: string; plugin: ExpoPlugin } | undefined;
  const { folders, generation } = pluginFolders(dir);
  for (const { name, dir: folder } of folders) {
    const file = join(folder, "expo.ts");
    if (!existsSync(file)) continue;
    const plugin: ExpoPlugin = requireModule(generation, file).expoPlugin;
    if (plugin?.version !== 1 || typeof plugin.id !== "string" || !/^[a-z][a-z0-9-]*$/.test(plugin.id) || typeof plugin.plan !== "function") throw new Error(`${file}: expected a version 1 expo plugin.`);
    if (found) throw new Error(`Both ${found.name} and ${name} provide the expo; remove one of them.`);
    found = { name, plugin };
  }
  if (!found) throw new Error('No Expo plugin is loaded. Add passe.use("./plugins/expo") to init.ts and restart Passe to route tasks.');
  return { plugin: found.plugin, from: found.name };
}
