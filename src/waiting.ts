import type { WakeCondition } from "./plugin-api.ts";
import { extendWaiting } from "./wake-conditions.ts";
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
let conditions: readonly WakeCondition[] = [];
let extended: { base: PluginWaiting; active: PluginWaiting } | undefined;

export function useWakeConditions(next: readonly WakeCondition[]) {
  conditions = next;
  extended = undefined;
}

export function waiting(): PluginWaiting | undefined {
  const base = installed ?? (waitingSettings().enabled ? bundledWaiting() : undefined);
  if (!base || !conditions.length) return base;
  if (extended?.base !== base) extended = { base, active: extendWaiting(base, waitingApi(), conditions) };
  return extended.active;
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
