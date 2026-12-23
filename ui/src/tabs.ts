import type { PanelMount } from "../../src/plugin-api.ts";
import type { Tab } from "../../src/panels.ts";
import { startTabs } from "./tab-host.ts";

async function load(tab: Tab): Promise<PanelMount> {
  if (!tab.module) throw new Error(`Missing panel module for ${tab.plugin}.`);
  const loaded = await import(tab.module) as { mount?: unknown };
  if (typeof loaded.mount !== "function") throw new Error(`${tab.plugin}'s panel does not export a mount function.`);
  return loaded.mount as PanelMount;
}

startTabs(load);
