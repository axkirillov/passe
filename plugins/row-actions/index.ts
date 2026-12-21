import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";

import type { ParkedRow, Session } from "../../src/line.ts";
import type { PluginRowActions, RowMenuItem, SwitchGroup } from "passe/plugin-api";
import { expoItems, linksOf, parkedItems, rowItems, scheduledItems } from "./menus.ts";

type Catalog = { models: readonly { id: string }[]; aliases: readonly string[] };

export type RowActionsSettings = { switchTo?: unknown };

function object(value: unknown, what: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${what} must be an object.`);
  return value as Record<string, unknown>;
}

export function switchGroups({ models, aliases }: Catalog, settings: RowActionsSettings): SwitchGroup[] {
  const { families } = object(settings.switchTo, "switchTo");
  const named = object(families, "switchTo.families");
  const available = new Set(models.map(model => model.id));
  const assigned = new Set<string>();
  const groups: SwitchGroup[] = [];
  for (const [label, ids] of Object.entries(named)) {
    if (!label.trim() || label !== label.trim() || ["aliases", "other models"].includes(label.toLowerCase())) throw new Error(`Invalid family name in switchTo: ${JSON.stringify(label)}.`);
    if (!Array.isArray(ids)) throw new Error(`Family ${label} needs a list of model IDs.`);
    const present: string[] = [];
    for (const id of ids) {
      if (typeof id !== "string" || !/^[a-z][a-z0-9_-]*$/.test(id) || assigned.has(id)) throw new Error(`Invalid or repeated model ID in family ${label}.`);
      assigned.add(id);
      if (available.has(id)) present.push(id);
    }
    if (present.length) groups.push({ label, models: present });
  }
  const other = [...available].filter(id => !assigned.has(id));
  if (other.length) groups.push({ label: "Other models", models: other });
  if (aliases.length) groups.push({ label: "Aliases", aliases });
  return groups;
}

function switcherOf(read: () => RowActionsSettings) {
  let settings: RowActionsSettings;
  try { settings = read(); }
  catch (e) { return `Row actions settings: ${e instanceof Error ? e.message : String(e)}`; }
  return settings.switchTo === undefined ? undefined : (catalog: Catalog) => switchGroups(catalog, settings);
}

export function rowActionsWith(read: () => RowActionsSettings): PluginRowActions {
  return {
    session: (row: Session): RowMenuItem[] => rowItems(row, row.pendingRestart, switcherOf(read)),
    parked: (row: ParkedRow): RowMenuItem[] => row.wake ? scheduledItems(linksOf(row)) : parkedItems(linksOf(row), row),
    expo: (): RowMenuItem[] => expoItems(),
  };
}

let cached: { mtimeMs: number; settings: RowActionsSettings } | undefined;

function ownSettings(): RowActionsSettings {
  const file = fileURLToPath(new URL("./plugin.json", import.meta.url));
  const { mtimeMs } = statSync(file);
  if (cached?.mtimeMs !== mtimeMs) cached = { mtimeMs, settings: object(JSON.parse(readFileSync(file, "utf8")), "plugin.json") };
  return cached.settings;
}

export const rowActions = rowActionsWith(ownSettings);
