import { existsSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

import { expoPlugin as bundled } from "../plugins/expo/expo.ts";
import type { ExpoPlugin } from "./plugin-api.ts";
import { pluginsDir } from "./plugins.ts";

export type LoadedExpo = { plugin: ExpoPlugin; from?: string };

export function loadExpo(dir = pluginsDir(), fallback: ExpoPlugin = bundled): LoadedExpo {
  let found: { name: string; plugin: ExpoPlugin } | undefined;
  for (const name of existsSync(dir) ? readdirSync(dir).sort() : []) {
    const file = join(dir, name, "expo.ts");
    if (name.startsWith(".") || !existsSync(file) || !existsSync(join(dir, name, "index.ts"))) continue;
    const plugin: ExpoPlugin = createRequire(file)(file).expoPlugin;
    if (plugin?.version !== 1 || typeof plugin.id !== "string" || !/^[a-z][a-z0-9-]*$/.test(plugin.id) || typeof plugin.plan !== "function") throw new Error(`${file}: expected a version 1 expo plugin.`);
    if (found) throw new Error(`Both ${found.name} and ${name} provide the expo; remove one of them.`);
    found = { name, plugin };
  }
  return found ? { plugin: found.plugin, from: found.name } : { plugin: fallback };
}
