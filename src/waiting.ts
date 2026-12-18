import { statSync } from "node:fs";
import { join } from "node:path";

import { waiting as bundled } from "../plugins/waiting/index.ts";
import waitingSchema from "../plugins/waiting/settings.schema.json" with { type: "json" };
import { taskHome } from "./paths.ts";
import { schemaProblems, userSettings } from "./plugin-settings.ts";
import type { PluginWaiting } from "./waiting-api.ts";

export type { PluginWaiting, StopAsk, WaitAsk, WaitCheck, WaitGroup } from "./waiting-api.ts";

export function bundledWaiting(): PluginWaiting {
  return bundled;
}

function pluginsDir(): string {
  return join(taskHome(), "plugins");
}

export function waitingSettingsFile(dir = pluginsDir()): string {
  return join(dir, "waiting", "plugin.json");
}

export function waitingEnabled(dir = pluginsDir()): boolean {
  const settings = userSettings(dir, "waiting");
  if (settings === undefined) return true;
  const problems = schemaProblems(waitingSchema, settings);
  if (problems.length > 0) throw new Error(`${waitingSettingsFile(dir)}: ${problems.join(" ")}`);
  return (settings as { enabled?: boolean }).enabled !== false;
}

let installed: PluginWaiting | undefined;
let enabledCache: { file: string; stamp: number; enabled: boolean } | undefined;

function enabledNow(): boolean {
  const file = waitingSettingsFile();
  const stamp = statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? -1;
  if (enabledCache?.file === file && enabledCache.stamp === stamp) return enabledCache.enabled;
  let enabled = true;
  try { enabled = waitingEnabled(); }
  catch (error) { process.stderr.write(`passe: ${error instanceof Error ? error.message : String(error)} Waiting stays on.\n`); }
  enabledCache = { file, stamp, enabled };
  return enabled;
}

export function waiting(): PluginWaiting | undefined {
  if (installed) return installed;
  return enabledNow() ? bundled : undefined;
}

export function useWaiting(replacement: PluginWaiting | undefined): void {
  installed = replacement;
}
