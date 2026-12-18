import { waiting as bundled } from "../plugins/waiting/index.ts";
import type { PluginWaiting } from "./waiting-api.ts";
import { waitingSettings } from "./waiting-settings.ts";

export type { PluginWaiting, StopAsk, WaitAsk, WaitCheck, WaitGroup } from "./waiting-api.ts";
export { waitingSettingsFile } from "./waiting-settings.ts";

export function bundledWaiting(): PluginWaiting {
  return bundled;
}

let installed: PluginWaiting | undefined;

export function waiting(): PluginWaiting | undefined {
  if (installed) return installed;
  return waitingSettings().enabled ? bundled : undefined;
}

export function useWaiting(replacement: PluginWaiting | undefined): void {
  installed = replacement;
}
