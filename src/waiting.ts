import { waiting as bundledPlugin } from "../plugins/waiting/index.ts";
import type { PluginWaiting, WaitingPlugin } from "./waiting-api.ts";
import { waitingApi } from "./waiting-host.ts";
import { waitingSettings } from "./waiting-settings.ts";

export type { PluginWaiting, StopAsk, WaitAsk, WaitCheck, WaitGroup } from "./waiting-api.ts";
export { waitingSettingsFile } from "./waiting-settings.ts";

let bundled: PluginWaiting | undefined;

export function bundledWaiting(): PluginWaiting {
  bundled ??= bundledPlugin(waitingApi());
  return bundled;
}

let installed: PluginWaiting | undefined;

export function waiting(): PluginWaiting | undefined {
  if (installed) return installed;
  return waitingSettings().enabled ? bundledWaiting() : undefined;
}

export function useWaiting(replacement: PluginWaiting | undefined): void {
  installed = replacement;
}

export function startWaiting(plugin: WaitingPlugin): PluginWaiting | string {
  try { return plugin(waitingApi()); }
  catch (error) { return error instanceof Error ? error.message : String(error); }
}
