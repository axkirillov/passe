import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";

import type {
  Chord,
  LineEntryView,
  LineFilterField,
  LineGroup,
  LineNavigationAction,
  LineNavigationKeyEvent,
  LineNavigationKeys,
  LineNavigationState,
  LineRowRef,
  LineSender,
  LineSessionView,
  LineView,
  OnScreen,
  PluginLine,
  PluginLineNavigation,
  PluginPane,
  SwitchGroup,
} from "passe/plugin-api";

type Catalog = { models: readonly { id: string }[]; aliases: readonly string[] };
type Rule = { title: string; empty: string; leaveWhenEmpty?: boolean; rows(line: LineView): LineRowRef[] };

const sessions = (line: LineView, keep: (session: LineSessionView) => boolean): LineRowRef[] =>
  (line.sessions ?? []).filter(keep).map(session => ({ kind: "session", id: session.sessionId }));
const waits = (line: LineView, group: string): LineRowRef[] =>
  (line.scheduled ?? []).filter((one: LineEntryView) => one.waitGroup === group).map(one => ({ kind: "scheduled", id: one.key }));

export const groupRules: Record<string, Rule> = {
  relay: { title: "relay", empty: "nothing on a relay", leaveWhenEmpty: true, rows: line => sessions(line, s => s.bucket === "needsYou" && s.relay !== undefined) },
  working: { title: "working", empty: "nothing working", rows: line => sessions(line, s => s.bucket === "working") },
  parked: { title: "parked", empty: "nothing parked", rows: line => (line.parked ?? []).map(one => ({ kind: "parked", id: one.key })) },
  promptUp: { title: "prompt up", empty: "nothing with its prompt up", rows: line => sessions(line, s => s.bucket === "needsYou" && s.relay === undefined) },
  idle: { title: "idle", empty: "nothing idle", rows: line => sessions(line, s => s.bucket === "idle") },
  expos: { title: "expos", empty: "no expos", rows: line => (line.expos ?? []).map(expo => ({ kind: "expo", id: expo.sessionId })) },
  noWindow: { title: "no window", empty: "nothing without a window", rows: line => sessions(line, s => s.bucket === "noWindow") },
  lost: { title: "lost", empty: "nothing lost", rows: line => (line.gone ?? []).map(gone => ({ kind: "lost", id: gone.sessionId })) },
};

const filterFields = new Map<string, LineFilterField>([
  ["group", "group"], ["phase", "workflow.phase"], ["workflow", "workflow.name"],
  ["status", "status"], ["harness", "agent"], ["model", "model"],
]);

export type LineSettings = {
  groups?: unknown;
  filters?: unknown;
  sender?: unknown;
  navigation?: unknown;
  switchTo?: unknown;
};

function object(value: unknown, what: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${what} must be an object.`);
  return value as Record<string, unknown>;
}

const waitsAfter = "working";

export function groupsOf(settings: LineSettings, waitIds: readonly string[] = []): string[] {
  const { groups } = settings;
  const known = Object.keys(groupRules);
  if (groups === undefined) return known.flatMap(id => id === waitsAfter ? [id, ...waitIds] : [id]);
  if (!Array.isArray(groups) || new Set(groups).size !== groups.length) throw new Error("groups must be a list of distinct group names.");
  for (const id of groups) {
    if (typeof id !== "string") throw new Error(`Line groups are names; ${String(id)} is not one. Choose from ${[...known, ...waitIds].join(", ")}.`);
  }
  return groups.filter((id: string) => id in groupRules || waitIds.includes(id));
}

export function filtersOf(settings: LineSettings) {
  if (settings.filters === undefined) return [];
  return Object.entries(object(settings.filters, "filters")).flatMap(([name, mode]) => {
    const field = filterFields.get(name);
    if (!field) throw new Error(`Unknown Line filter: ${name}.`);
    if (mode === "inactive") return [];
    if (mode !== "always" && mode !== "foldable") throw new Error(`filters.${name} must be always, foldable or inactive.`);
    return [{ field, label: name[0].toUpperCase() + name.slice(1), foldable: mode === "foldable" }];
  });
}

export function senderOf(settings: LineSettings, onScreen: OnScreen): LineSender | undefined {
  if (settings.sender === undefined) return undefined;
  const { group } = object(settings.sender, "sender");
  if (group !== undefined && typeof group !== "string") throw new Error("sender.group must name a group.");
  const { sessionId, document, card, task } = onScreen;
  const showing = card ? `showing the ${card} card` : document ? `showing ${document}` : "showing a document";
  const folder = !sessionId && task?.split("/").filter(Boolean).pop();
  return { label: folder ? `${showing} from ${folder}` : showing, ...(group && { inlineGroup: group }) };
}

const alphabet = [..."abcdefghijklmnopqrstuvwxyz"];

export function navigationOf(settings: LineSettings): PluginLineNavigation | undefined {
  if (settings.navigation === undefined) return undefined;
  const { focus } = object(settings.navigation, "navigation");
  if (typeof focus !== "string" || !/^[a-z]$/.test(focus)) throw new Error("navigation.focus must be one lowercase letter.");
  const keys = (state: LineNavigationState): LineNavigationKeys => {
    const unused = new Set(alphabet);
    const groups: Record<string, string> = {};
    for (const { id, title } of state.groups) {
      const letter = [...title.toLowerCase()].find(ch => unused.has(ch)) ?? unused.values().next().value;
      if (!letter) break;
      groups[id] = letter;
      unused.delete(letter);
    }
    const pool = [..."123456789", ...unused];
    const rows = Object.fromEntries(state.rows.slice(0, pool.length).map(({ key }, i) => [key, pool[i]]));
    return { groups, rows };
  };
  return {
    chord(press: Chord, mac: boolean) {
      if (press.type !== "keyDown" || press.alt || press.key.toLowerCase() !== focus) return false;
      return mac ? !!press.meta && !press.control && !press.shift : !!press.control && !!press.shift && !press.meta;
    },
    keys,
    onKey({ key, shift }: LineNavigationKeyEvent, state: LineNavigationState): LineNavigationAction {
      if (shift || !/^[1-9a-z]$/.test(key)) return { kind: "none" };
      const assigned = keys(state);
      const group = Object.entries(assigned.groups ?? {}).find(([, letter]) => letter === key);
      if (group) return { kind: "group", id: group[0] };
      const row = Object.entries(assigned.rows ?? {}).find(([, badge]) => badge === key);
      return row ? { kind: "row", key: row[0] } : { kind: "none" };
    },
  };
}

export function switchGroups({ models, aliases }: Catalog, settings: LineSettings): SwitchGroup[] {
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

export function lineWith(read: () => LineSettings): PluginLine {
  return {
    groups(line: LineView): LineGroup[] {
      const waitGroups = line.waitGroups ?? [];
      return groupsOf(read(), waitGroups.map(group => group.id)).map(id => {
        const wait = waitGroups.find(group => group.id === id);
        if (wait) return { id, title: wait.title, empty: `nothing ${wait.title}`, rows: waits(line, id) };
        const { rows, ...rule } = groupRules[id];
        return { id, ...rule, rows: rows(line) };
      });
    },
    filters: () => filtersOf(read()),
    sender: (onScreen: OnScreen) => senderOf(read(), onScreen),
    navigation: () => navigationOf(read()),
    switcher: () => {
      const settings = read();
      return settings.switchTo === undefined ? undefined : (catalog: Catalog) => switchGroups(catalog, settings);
    },
  };
}

let cached: { mtimeMs: number; settings: LineSettings } | undefined;

function ownSettings(): LineSettings {
  const file = fileURLToPath(new URL("./plugin.json", import.meta.url));
  const { mtimeMs } = statSync(file);
  if (cached?.mtimeMs !== mtimeMs) cached = { mtimeMs, settings: object(JSON.parse(readFileSync(file, "utf8")), "plugin.json") };
  return cached.settings;
}

export const line = lineWith(ownSettings);

export const pane: PluginPane = { page: "passe-ui://app/line.html" };
