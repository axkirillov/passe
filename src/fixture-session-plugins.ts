import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { pluginsDir } from "./plugins.ts";

export function installSessionPlugin(name: "handoff" | "log" | "expo", settings?: unknown, dir = pluginsDir()): string {
  const target = join(dir, name);
  mkdirSync(target, { recursive: true });
  cpSync(fileURLToPath(new URL(`../plugins/${name}/`, import.meta.url)), target, { recursive: true });
  writeFileSync(join(target, "package.json"), '{"type":"module"}\n');
  if (settings !== undefined) writeFileSync(join(target, "plugin.json"), JSON.stringify(settings, null, 2) + "\n");
  return target;
}

export function installSessionPlugins(dir = pluginsDir()): void {
  installSessionPlugin("handoff", undefined, dir);
  installSessionPlugin("log", undefined, dir);
}
