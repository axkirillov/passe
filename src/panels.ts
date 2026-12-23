import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { agentDir } from "./paths.ts";
import { panel as activityPanel } from "../plugins/activity-tab/index.ts";

import type { PanelServer, PluginPanel } from "./plugin-api.ts";
export type { PanelServeApi, PanelServer, PluginPanel } from "./plugin-api.ts";

export type LinePanelRef = { plugin: string; module?: string };
export type Tab = { id: string; title: string; plugin: string; module?: string };
export type PanelPlugin = { name: string; panel?: PluginPanel; panelFile?: string };
export type Chosen = { id: string; title: string; plugin: string; panel: PluginPanel; file?: string };

export const bundledPanels: { name: string; panel: PluginPanel }[] = [
  { name: "activity-tab", panel: activityPanel },
];

const idPattern = /^[a-z][a-z0-9-]*$/;

export function panelOf(value: unknown): PluginPanel | string | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object") return "panel must be an object.";
  const { id, title, serve } = value as Record<string, unknown>;
  if (typeof id !== "string" || !idPattern.test(id)) return "panel.id must be lowercase letters, digits, and hyphens, starting with a letter.";
  if (typeof title !== "string" || !title.trim()) return "panel needs a title.";
  if (serve !== undefined && typeof serve !== "function") return "panel.serve must be a function.";
  return value as PluginPanel;
}

export function linePanelFileIn(dir: string): string | undefined {
  if (dir.startsWith("bundled:")) return undefined;
  return ["line-panel.ts", "line-panel.js"].map((name) => join(dir, name)).find((file) => existsSync(file));
}

export function panelFileIn(dir: string): string | undefined {
  return ["panel.ts", "panel.js"].map((name) => join(dir, name)).find((file) => existsSync(file));
}

export function chooseTabs(installed: readonly PanelPlugin[], order?: readonly string[], bundled = bundledPanels): { tabs: Chosen[]; problems: string[] } {
  const problems: string[] = [];
  const offering = new Map<string, PanelPlugin[]>();
  for (const plugin of installed) {
    if (!plugin.panel) continue;
    offering.set(plugin.panel.id, [...offering.get(plugin.panel.id) ?? [], plugin]);
  }
  const byId = new Map<string, Chosen>();
  for (const { name, panel } of bundled) {
    const providers = offering.get(panel.id) ?? [];
    const installedDefault = providers.find(plugin => plugin.name === name);
    const file = installedDefault?.panelFile ?? join(agentDir(), "..", "dist", name, "panel.ts");
    const chosen = installedDefault?.panel ?? panel;
    byId.set(panel.id, { id: panel.id, title: chosen.title, plugin: name, panel: chosen, file });
    if (installedDefault) offering.set(panel.id, providers.filter(plugin => plugin !== installedDefault));
  }
  const natural = bundled.map(({ panel }) => panel.id);
  for (const [id, plugins] of offering) {
    if (!plugins.length) continue;
    if (!natural.includes(id)) natural.push(id);
    if (plugins.length > 1) {
      problems.push(`more than one plugin provides the "${id}" tab: ${plugins.map((plugin) => plugin.name).join(", ")}.`);
      continue;
    }
    const [plugin] = plugins;
    byId.set(id, { id, title: plugin.panel!.title, plugin: plugin.name, panel: plugin.panel!, file: plugin.panelFile });
  }
  const wanted = order ?? natural;
  const tabs: Chosen[] = [];
  for (const id of wanted) {
    const tab = byId.get(id);
    if (tab) tabs.push(tab);
    else if (order) problems.push(`tabs in passe.json names "${id}", which no plugin provides.`);
  }
  return { tabs, problems };
}

export function compilePanel(file: string, outDir = join(tmpdir(), "passe-panels")): string {
  const source = readFileSync(file, "utf8");
  const code = file.endsWith(".ts") ? stripTypeScriptTypes(source, { mode: "strip" }) : source;
  const hash = createHash("sha256").update(file).update("\0").update(code).digest("hex").slice(0, 16);
  mkdirSync(outDir, { recursive: true });
  const out = join(outDir, `${hash}.mjs`);
  if (!existsSync(out)) writeFileSync(out, code);
  return pathToFileURL(out).href;
}
