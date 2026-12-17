import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { ActivityUpdate } from "./activity.ts";

export const pluginCodeCheckMs = 15_000;
export const pluginsChangedCardId = "plugins-changed";

const codeFile = /\.(?:[cm]?[jt]s)$/;

export function pluginCodeStamp(dir: string): string {
  const stamps: string[] = [];
  const walk = (folder: string) => {
    let entries;
    try { entries = readdirSync(folder, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
      const path = join(folder, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile() && codeFile.test(entry.name)) {
        const stat = statSync(path, { throwIfNoEntry: false });
        if (stat) stamps.push(`${path} ${stat.mtimeMs} ${stat.size}`);
      }
    }
  };
  walk(dir);
  return stamps.sort().join("\n");
}

export function pluginsChangedCard(): ActivityUpdate {
  return {
    id: pluginsChangedCardId,
    state: "offer",
    title: "Plugins changed — restart passe to use them",
    detail: "Passe keeps running the plugin code it loaded when it started.",
    action: "Restart",
  };
}

export type PluginWatch = { posted: boolean; update?: ActivityUpdate };

export function watchPluginCode(loaded: string, current: string, posted: boolean): PluginWatch {
  if (current !== loaded) return posted ? { posted } : { posted: true, update: pluginsChangedCard() };
  return posted ? { posted: false, update: { id: pluginsChangedCardId, state: "offer", title: "", gone: true } } : { posted };
}
