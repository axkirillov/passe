import { steps } from "../plugins/waiting/steps.ts";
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

export function waitingSteps() {
  const active = waiting();
  return active ? active.steps ?? steps : [];
}

let installedPage: string | undefined;

export function waitingPage(): string | undefined {
  return installedPage;
}

export function useWaiting(replacement: PluginWaiting | undefined, page?: string): void {
  installedPage = page;
  installed = replacement;
}

export function startWaiting(plugin: WaitingPlugin): PluginWaiting | string {
  try { return plugin(waitingApi()); }
  catch (error) { return error instanceof Error ? error.message : String(error); }
}
