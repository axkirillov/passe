import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";
import { pathToFileURL } from "node:url";

import { askCard as doneCard } from "../plugins/done-card/index.ts";
import doneCardSettings from "../plugins/done-card/plugin.json" with { type: "json" };
import { commands as paletteCommands, palette as bundledPaletteProvider } from "../plugins/palette/index.ts";
import paletteSettings from "../plugins/palette/plugin.json" with { type: "json" };
import { composeCard as bundledComposeCard } from "../plugins/compose/index.ts";
import composeSettings from "../plugins/compose/plugin.json" with { type: "json" };
import { pane as activityPane } from "../plugins/activity/index.ts";
import activitySettings from "../plugins/activity/plugin.json" with { type: "json" };
import { pane as logShelfPane } from "../plugins/log-shelf/index.ts";
import logShelfSettings from "../plugins/log-shelf/plugin.json" with { type: "json" };
import { pane as linePane } from "../plugins/line/index.ts";
import lineSettings from "../plugins/line/plugin.json" with { type: "json" };

import type { ActivityUpdate } from "./activity.ts";
import type { Chord } from "./chord.ts";
import { commandKeysOf, pluginCommandsOf, type CommandSource, type PluginCommand } from "./commands.ts";
import { doneHistoryOf, type DoneHistory } from "./done.ts";
import { paletteOf, type PluginPalette } from "./palette.ts";
import type { ErrorReport } from "./error-report.ts";
import { paneSettingsOf, type FramePane, type PaneSettings } from "./frame.ts";
import type { OnScreen, Session } from "./line.ts";
import type { Result } from "./lifecycle.ts";
import { taskHome } from "./paths.ts";
import { readSchema, schemaProblems, userSettings, type SettingsCheck } from "./plugin-settings.ts";
import type { InboxSource } from "./inbox-sources.ts";
import { actionKeysOf, type ActionKeys } from "./keymap.ts";
import type { LineSwitcher } from "./rowmenu.ts";
import type { UsageProvider } from "./usage.ts";
import type { Started } from "./start-task.ts";

export type PluginApi = { taskHome: string; startTask(start: unknown): Promise<Started> };
export type ErrorAction = { label: string; key?: string; run(reports: ErrorReport[], passe: PluginApi): Promise<Started> | Started };

export type PluginAskOptions = { kind: string; message: string; data?: unknown; declinedText?: string };
export type PluginCliApi = { taskHome: string; caller(): Session; ask(options: PluginAskOptions): Promise<number> };
export type PluginCli = { name: string; summary: string; run(args: string[], passe: PluginCliApi): Promise<number> | number };

export type AskCardButton = { id: string; label: string; key?: string; tone?: "primary" | "default"; disabled?: boolean };
export type AskCardPrompt = { label: string; icon: "key" | "clock"; requester?: string; message: string; note?: string };
export type AskCardFace = {
  heading: string;
  subtitle?: string;
  subtitleKind?: "command";
  prompt?: AskCardPrompt;
  buttons: AskCardButton[];
  trouble?: string;
};
export type AskCardResult = { ok: true } | { ok: false; why: string };
export type AskCardRunResult = { ok: true; note: string } | { ok: false; why: string };
export type AskCardRelayResult = { edited: true; diff: string } | { edited: false } | { error: string };
export type AskCardActivity = { title: string; detail: string; doneTitle: string };
export type AskCardSession = { sessionId: string; cwd: string; worktree: string; named?: string };
export type EndTarget =
  | { kind: "ready" }
  | { kind: "successor"; id: string; label: string }
  | { kind: "moving" }
  | { kind: "unavailable" };
export type AskCardContext = {
  sessionId: string;
  file: string;
  data: unknown;
  taskHome: string;
  session(): Promise<AskCardSession | undefined>;
  update(face?: AskCardFace): void;
  decline(): Promise<AskCardResult>;
  complete(run: () => Promise<AskCardRunResult>, activity: AskCardActivity): Promise<AskCardResult>;
  openUrl(url: string): void;
  openRelay(options: { content: string; name?: string; cwd?: string }): Promise<AskCardRelayResult>;
  replyAndClose(text: string): Promise<AskCardResult>;
  text(): Promise<string | undefined>;
  endTarget(): EndTarget;
  endTask(seen: EndTarget): Promise<AskCardResult>;
};
export type AskCardInstance = {
  face(): AskCardFace;
  press(buttonId: string): Promise<AskCardResult> | AskCardResult;
  dispose?(): void;
};
export type PluginAskCard = { kind: string; open(ctx: AskCardContext): AskCardInstance };

export type PluginActivityApi = {
  harnessEnabled(id: string): boolean;
  taskHome: string;
  post(update: ActivityUpdate): void;
};
export type HandledErrors = {
  reports: ErrorReport[];
  task: string;
  worktree: string;
  dir: string;
  pane: string;
};
export type PluginActivity = {
  onReady?(passe: PluginActivityApi): void;
  onPost?(update: ActivityUpdate, passe: PluginActivityApi): ActivityUpdate | null | undefined;
  onAction?(id: string, passe: PluginActivityApi): void;
  onDismiss?(id: string, passe: PluginActivityApi): void;
  onErrorHandled?(event: HandledErrors, passe: PluginActivityApi): void;
  onTaskDone?(event: { task: string }, passe: PluginActivityApi): void;
};

export type IdleSession = { sessionId: string; worktree: string; workflow?: { name: string; phase: string; status: string } };
export type IdleNudge = { after: number; message: string };
export type IdleCheckApi = { taskHome: string };
export type PluginIdleCheck = { nudge(session: IdleSession, passe: IdleCheckApi): IdleNudge | undefined };

export type LineSender = { label: string; inlineGroup?: string };
export type LineNavigationGroup = { id: string; title: string; count: number; active: boolean };
export type LineNavigationRow = { key: string; ended: boolean };
export type LineNavigationState = { groups: LineNavigationGroup[]; rows: LineNavigationRow[] };
export type LineNavigationKeys = { groups?: Record<string, string>; rows?: Record<string, string> };
export type LineNavigationKeyEvent = { key: string; shift: boolean };
export type LineNavigationAction =
  | { kind: "group"; id: string; release?: boolean }
  | { kind: "row"; key: string; release?: boolean }
  | { kind: "release" }
  | { kind: "none" };
export type PluginLineNavigation = {
  chord(press: Chord, mac: boolean): boolean;
  keys(state: LineNavigationState): LineNavigationKeys;
  onKey(event: LineNavigationKeyEvent, state: LineNavigationState): LineNavigationAction;
};

const liveGroups = ["working", "idle", "relay", "promptUp", "noWindow"] as const;
export type LineButtonFace = { id: string; label: string; group: typeof liveGroups[number] };
type ButtonRow = { worktree: string; park(): Promise<Result> };
export type LineButton = Omit<LineButtonFace, "id"> & { run(rows: readonly ButtonRow[]): Result | Promise<Result> };

function lineButtonOf(value: unknown): LineButton | string | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object") return "lineButton must be an object.";
  const { group, label, run } = value as Partial<LineButton>;
  if (!group || !liveGroups.includes(group)) return `lineButton.group must be one of ${liveGroups.join(", ")}.`;
  if (typeof label !== "string" || !label.trim()) return "lineButton needs a label.";
  if (typeof run !== "function") return "lineButton needs a run function.";
  return { group, label, run };
}

export type Keymap = Record<string, string>;
export const composeActions = ["open-task", "open-inbox", "start", "newline", "hold", "cancel", "up", "down", "less", "more", "erase", "edit", "remove", "models"] as const;
export type PluginComposeCard = { page: string };
export type ComposeCard = { plugin: string; page?: string; keys: ActionKeys; trouble?: string };
export type PluginPane = { page: string };
export type FramedPane = FramePane & { url: string };
export type Plugin = {
  name: string;
  dir: string;
  keys?: Keymap;
  commands?: PluginCommand[];
  commandKeys?: ActionKeys;
  palette?: PluginPalette;
  values?: unknown;
  composeCard?: PluginComposeCard;
  composeKeys?: ActionKeys;
  pane?: PluginPane;
  paneSettings?: PaneSettings;
  paneTrouble?: string;
  doneHistory?: DoneHistory;
  inboxSource?: InboxSource;
  errorAction?: ErrorAction;
  cli?: PluginCli;
  askCard?: PluginAskCard;
  activity?: PluginActivity;
  lineFilters?: () => unknown;
  lineSender?: (onScreen: OnScreen) => unknown;
  lineNavigation?: PluginLineNavigation;
  lineSwitcher?: LineSwitcher;
  lineButton?: LineButton;
  usage?: UsageProvider;
  idleCheck?: PluginIdleCheck;
  settings?: { schema: object; check?: SettingsCheck };
  skillsDir?: string;
};
export type Plugins = { plugins: Plugin[]; problems: string[] };
export type OfferedAction = { label: string; key?: string };
export type PluginSkillDir = { name: string; pluginDir: string; skillsDir: string; manifest?: boolean };

const slugPattern = /^[a-z][a-z0-9-]*$/;
const activityHooks = ["onReady", "onPost", "onAction", "onDismiss", "onErrorHandled", "onTaskDone"] as const;

export function pluginsDir(): string {
  return join(taskHome(), "plugins");
}

function errorActionOf(value: unknown): ErrorAction | string | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object") return "errorAction must be an object.";
  const { label, key, run } = value as Record<string, unknown>;
  if (typeof label !== "string" || !label.trim()) return "errorAction needs a label.";
  if (key !== undefined && (typeof key !== "string" || !/^[a-z]$/.test(key))) return "errorAction's key must be one lowercase letter.";
  if (typeof run !== "function") return "errorAction needs a run function.";
  return value as ErrorAction;
}

function cliOf(value: unknown): PluginCli | string | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object") return "cli must be an object.";
  const { name, summary, run } = value as Record<string, unknown>;
  if (typeof name !== "string" || !slugPattern.test(name)) return "cli.name must be lowercase letters, digits, and hyphens, starting with a letter.";
  if (typeof summary !== "string" || !summary.trim()) return "cli needs a summary.";
  if (typeof run !== "function") return "cli needs a run function.";
  return value as PluginCli;
}

function askCardOf(value: unknown): PluginAskCard | string | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object") return "askCard must be an object.";
  const { kind, open } = value as Record<string, unknown>;
  if (typeof kind !== "string" || !slugPattern.test(kind)) return "askCard.kind must be lowercase letters, digits, and hyphens, starting with a letter.";
  if (typeof open !== "function") return "askCard needs an open function.";
  return value as PluginAskCard;
}

export const uiPagePrefix = "passe-ui://app/";

function paneOf(value: unknown, dir: string): PluginPane | string | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object") return "pane must be an object.";
  const { page } = value as Record<string, unknown>;
  if (typeof page !== "string" || !page.endsWith(".html")) return "pane.page must name an .html file in the plugin's folder or under passe-ui://app/.";
  if (page.startsWith(uiPagePrefix)) return { page };
  const inside = relative(dir, join(dir, page));
  if (isAbsolute(page) || inside.startsWith("..")) return "pane.page must stay inside the plugin's folder.";
  if (!existsSync(join(dir, page))) return `pane.page ${page} does not exist.`;
  return { page };
}

function settingsPane(dir: string): PaneSettings | string {
  return ownPaneSettings(dir) ?? paneSettingsOf(undefined);
}

function composeCardOf(value: unknown, dir: string): PluginComposeCard | string | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object") return "composeCard must be an object.";
  const { page } = value as Record<string, unknown>;
  if (typeof page !== "string" || !page.endsWith(".html")) return "composeCard.page must name an .html file in the plugin's folder.";
  const inside = relative(dir, join(dir, page));
  if (isAbsolute(page) || inside.startsWith("..")) return "composeCard.page must stay inside the plugin's folder.";
  if (!existsSync(join(dir, page))) return `composeCard.page ${page} does not exist.`;
  return { page };
}

function inboxSourceOf(value: unknown): InboxSource | string | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object") return "inboxSource must be an object.";
  const hooks = ["sync", "priority", "take"] as const;
  const source = value as InboxSource;
  for (const hook of hooks) {
    if (source[hook] !== undefined && typeof source[hook] !== "function") return `inboxSource.${hook} must be a function.`;
  }
  return hooks.some(hook => source[hook]) ? source : "inboxSource needs a sync, priority or take function.";
}

function activityOf(value: unknown): PluginActivity | string | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object") return "activity must be an object.";
  const record = value as Record<string, unknown>;
  let hasHook = false;
  for (const hook of activityHooks) {
    if (record[hook] === undefined) continue;
    if (typeof record[hook] !== "function") return `activity.${hook} must be a function.`;
    hasHook = true;
  }
  if (!hasHook) return `activity needs at least one of ${activityHooks.join(", ")}.`;
  return value as PluginActivity;
}

function idleCheckOf(value: unknown): PluginIdleCheck | string | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object") return "idleCheck must be an object.";
  if (typeof (value as Record<string, unknown>).nudge !== "function") return "idleCheck needs a nudge function.";
  return value as PluginIdleCheck;
}

function lineNavigationOf(value: unknown): PluginLineNavigation | string | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object") return "lineNavigation must be an object.";
  const { chord, keys, onKey } = value as Record<string, unknown>;
  if (typeof chord !== "function") return "lineNavigation needs a chord function.";
  if (typeof keys !== "function") return "lineNavigation needs a keys function.";
  if (typeof onKey !== "function") return "lineNavigation needs an onKey function.";
  return value as PluginLineNavigation;
}

export function keymapOf(value: unknown): Keymap | string | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) return "keys must map button IDs to letters.";
  const keys: Keymap = {};
  for (const [id, key] of Object.entries(value)) {
    if (typeof key !== "string" || !/^[a-z0-9]$/.test(key)) return `keys.${id} must be one lowercase letter or digit.`;
    keys[id] = key;
  }
  return keys;
}

export function pluginSettings(dir: string): unknown {
  const file = join(dir, "plugin.json");
  if (!existsSync(file)) return undefined;
  return JSON.parse(readFileSync(file, "utf8"));
}

function settingsComposeKeys(dir: string): ActionKeys | string {
  const { values, problem } = valuesOf(dir);
  if (problem) return problem;
  if (!values || typeof values !== "object" || Array.isArray(values)) return {};
  return actionKeysOf((values as { keys?: unknown }).keys, composeActions);
}

function valuesOf(dir: string): { values?: unknown; problem?: string } {
  try {
    return { values: pluginSettings(dir) };
  } catch (e) {
    return { problem: `plugin.json is not JSON: ${e instanceof Error ? e.message : String(e)}` };
  }
}

function settingsField(settings: unknown, field: string): unknown {
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) return undefined;
  return (settings as Record<string, unknown>)[field];
}

function settingsOf(dir: string, check: unknown): Plugin["settings"] | string | undefined {
  if (check !== undefined && typeof check !== "function") return "checkSettings must be a function.";
  const schema = readSchema(dir);
  if (schema === undefined) return check ? "checkSettings needs a settings.schema.json beside index.ts." : undefined;
  if (typeof schema === "string") return schema;
  let value: unknown;
  try {
    value = pluginSettings(dir);
  } catch (e) {
    return `plugin.json is not JSON: ${e instanceof Error ? e.message : String(e)}`;
  }
  if (value !== undefined) {
    const problems = schemaProblems(schema, value);
    if (problems.length) return `plugin.json: ${problems.join(" ")}`;
  }
  return { schema, ...(check ? { check: check as SettingsCheck } : {}) };
}

export function keyed(face: AskCardFace, keys: Keymap | undefined): AskCardFace {
  const taken = new Map<string, string>();
  const clashes: string[] = [];
  const buttons = face.buttons.map(({ key: _ignored, ...button }) => {
    const key = keys?.[button.id];
    if (!key) return button;
    const holder = taken.get(key);
    if (holder) {
      clashes.push(`${button.id} and ${holder} both use ⌘${key.toUpperCase()} in plugin.json; only ${holder} has it.`);
      return button;
    }
    taken.set(key, button.id);
    return { ...button, key };
  });
  const trouble = [face.trouble, ...clashes].filter(Boolean).join(" ");
  return { ...face, buttons, ...(trouble && { trouble }) };
}

export function pluginsStamp(dir = pluginsDir()): string {
  if (!existsSync(dir)) return "";
  const stamps: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    if (name.startsWith(".")) continue;
    const entry = join(dir, name, "index.ts");
    if (!existsSync(entry)) continue;
    try {
      const settings = statSync(join(dir, name, "plugin.json"), { throwIfNoEntry: false });
      stamps.push(`${name}:${statSync(entry).mtimeMs}:${settings?.mtimeMs ?? ""}`);
    } catch {}
  }
  return stamps.join(",");
}

export function lineNavigationStateOf(value: unknown): LineNavigationState | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { groups, rows } = value as Record<string, unknown>;
  if (!Array.isArray(groups) || !Array.isArray(rows)) return undefined;
  const validGroups: LineNavigationGroup[] = [];
  for (const one of groups) {
    if (!one || typeof one !== "object") return undefined;
    const { id, title, count, active } = one as Record<string, unknown>;
    if (typeof id !== "string" || typeof title !== "string" || typeof count !== "number" || typeof active !== "boolean") return undefined;
    validGroups.push({ id, title, count, active });
  }
  const validRows: LineNavigationRow[] = [];
  for (const one of rows) {
    if (!one || typeof one !== "object") return undefined;
    const { key, ended } = one as Record<string, unknown>;
    if (typeof key !== "string" || typeof ended !== "boolean") return undefined;
    validRows.push({ key, ended });
  }
  return { groups: validGroups, rows: validRows };
}

export function lineNavigationEventOf(value: unknown): LineNavigationKeyEvent | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { key, shift } = value as Record<string, unknown>;
  if (typeof key !== "string" || typeof shift !== "boolean") return undefined;
  return { key, shift };
}

function stringMapOf(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (typeof v === "string" && v.length > 0) out[k] = v;
  }
  return out;
}

export function lineNavigationKeysOf(value: unknown): LineNavigationKeys {
  if (!value || typeof value !== "object") return {};
  const { groups, rows } = value as Record<string, unknown>;
  const validGroups = stringMapOf(groups);
  const validRows = stringMapOf(rows);
  return {
    ...(validGroups && { groups: validGroups }),
    ...(validRows && { rows: validRows }),
  };
}

export function lineNavigationActionOf(value: unknown): LineNavigationAction {
  if (!value || typeof value !== "object") return { kind: "none" };
  const record = value as Record<string, unknown>;
  if (record.kind === "release") return { kind: "release" };
  if (record.kind === "group" && typeof record.id === "string" && record.id) {
    return { kind: "group", id: record.id, ...(record.release === true && { release: true }) };
  }
  if (record.kind === "row" && typeof record.key === "string" && record.key) {
    return { kind: "row", key: record.key, ...(record.release === true && { release: true }) };
  }
  return { kind: "none" };
}

export async function loadPlugins(dir = pluginsDir(), load: (url: string) => Promise<Record<string, unknown>> = (url) => import(url)): Promise<Plugins> {
  if (!existsSync(dir)) return { plugins: [], problems: [] };
  const plugins: Plugin[] = [];
  const problems: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const pluginDir = join(dir, name);
    const entry = join(pluginDir, "index.ts");
    if (name.startsWith(".") || !existsSync(entry)) continue;
    try {
      const module = await load(`${pathToFileURL(entry).href}?version=${statSync(entry).mtimeMs}`);
      const errorAction = errorActionOf(module.errorAction);
      const cli = cliOf(module.cli);
      const askCard = askCardOf(module.askCard);
      const composeCard = composeCardOf(module.composeCard, pluginDir);
      if (typeof composeCard === "string") problems.push(`plugin ${name}: ${composeCard}`);
      const composeKeys = composeCard && typeof composeCard !== "string" ? settingsComposeKeys(pluginDir) : undefined;
      if (typeof composeKeys === "string") problems.push(`plugin ${name}: ${composeKeys}`);
      const pane = paneOf(module.pane, pluginDir);
      const paneSettings = pane && typeof pane !== "string" ? settingsPane(pluginDir) : undefined;
      const paneTrouble = typeof pane === "string" ? pane : typeof paneSettings === "string" ? paneSettings : undefined;
      if (paneTrouble) problems.push(`plugin ${name}: ${paneTrouble}`);
      const activity = activityOf(module.activity);
      const history = doneHistoryOf(module.doneHistory);
      if (typeof history === "string") problems.push(`plugin ${name}: ${history}`);
      const inboxSource = inboxSourceOf(module.inboxSource);
      if (typeof inboxSource === "string") problems.push(`plugin ${name}: ${inboxSource}`);
      const lineNavigation = lineNavigationOf(module.lineNavigation);
      const idleCheck = idleCheckOf(module.idleCheck);
      if (typeof idleCheck === "string") problems.push(`plugin ${name}: ${idleCheck}`);
      const lineButton = lineButtonOf(module.lineButton);
      if (typeof lineButton === "string") problems.push(`plugin ${name}: ${lineButton}`);
      const { lineFilters, lineSender, lineSwitcher, usage } = module;
      if (lineSender !== undefined && typeof lineSender !== "function") problems.push(`plugin ${name}: lineSender must be a function.`);
      if (lineFilters !== undefined && typeof lineFilters !== "function") problems.push(`plugin ${name}: lineFilters must be a function.`);
      const validUsage = usage !== null && typeof usage === "object" && "read" in usage && typeof usage.read === "function" && "watch" in usage && typeof usage.watch === "function";
      if (usage !== undefined && !validUsage) problems.push(`plugin ${name}: usage needs read and watch functions.`);
      if (lineSwitcher !== undefined && typeof lineSwitcher !== "function") problems.push(`plugin ${name}: lineSwitcher must be a function.`);
      if (typeof errorAction === "string") problems.push(`plugin ${name}: ${errorAction}`);
      if (typeof cli === "string") problems.push(`plugin ${name}: ${cli}`);
      if (typeof askCard === "string") problems.push(`plugin ${name}: ${askCard}`);
      if (typeof activity === "string") problems.push(`plugin ${name}: ${activity}`);
      if (typeof lineNavigation === "string") problems.push(`plugin ${name}: ${lineNavigation}`);
      const commands = pluginCommandsOf(module.commands);
      if (typeof commands === "string") problems.push(`plugin ${name}: ${commands}`);
      const palette = paletteOf(module.palette);
      if (typeof palette === "string") problems.push(`plugin ${name}: ${palette}`);
      const wantsValues = (askCard && typeof askCard !== "string") || (commands && typeof commands !== "string") || (palette && typeof palette !== "string");
      const { values, problem } = wantsValues ? valuesOf(pluginDir) : {};
      if (problem) problems.push(`plugin ${name}: ${problem}`);
      const settings = settingsOf(pluginDir, module.checkSettings);
      if (typeof settings === "string") problems.push(`plugin ${name}: ${settings}`);
      const keys = askCard && typeof askCard !== "string" ? keymapOf(settingsField(values, "keys")) : undefined;
      if (typeof keys === "string") problems.push(`plugin ${name}: ${keys}`);
      const commandKeys = commands && typeof commands !== "string" ? commandKeysOf(settingsField(values, "commands")) : undefined;
      if (typeof commandKeys === "string") problems.push(`plugin ${name}: ${commandKeys}`);
      const skills = join(pluginDir, "skills");
      const skillsDir = existsSync(skills) ? skills : undefined;
      plugins.push({
        name,
        dir: pluginDir,
        ...(keys && typeof keys !== "string" && { keys }),
        ...(commands && typeof commands !== "string" && { commands }),
        ...(commandKeys && typeof commandKeys !== "string" && { commandKeys }),
        ...(palette && typeof palette !== "string" && { palette }),
        ...(values !== undefined && { values }),
        ...(history && typeof history !== "string" && { doneHistory: history }),
        ...(errorAction && typeof errorAction !== "string" && { errorAction }),
        ...(cli && typeof cli !== "string" && { cli }),
        ...(askCard && typeof askCard !== "string" && { askCard }),
        ...(composeCard && typeof composeCard !== "string" && { composeCard, composeKeys: typeof composeKeys === "object" ? composeKeys : {} }),
        ...(pane && typeof pane !== "string" && paneSettings && typeof paneSettings !== "string" && { pane, paneSettings }),
        ...(paneTrouble && { paneTrouble }),
        ...(activity && typeof activity !== "string" && { activity }),
        ...(inboxSource && typeof inboxSource !== "string" && { inboxSource }),
        ...(lineNavigation && typeof lineNavigation !== "string" && { lineNavigation }),
        ...(typeof lineFilters === "function" && { lineFilters: lineFilters as () => unknown }),
        ...(typeof lineSender === "function" && { lineSender: lineSender as Plugin["lineSender"] }),
        ...(typeof lineSwitcher === "function" && { lineSwitcher: lineSwitcher as LineSwitcher }),
        ...(lineButton && typeof lineButton !== "string" && { lineButton }),
        ...(validUsage && { usage: usage as UsageProvider }),
        ...(idleCheck && typeof idleCheck !== "string" && { idleCheck }),
        ...(settings && typeof settings !== "string" && { settings }),
        ...(skillsDir && { skillsDir }),
      });
    } catch (e) {
      problems.push(`plugin ${name} did not load: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  const filters = plugins.filter(plugin => plugin.lineFilters);
  if (filters.length > 1) problems.push(`more than one plugin provides lineFilters: ${filters.map(plugin => plugin.name).join(", ")}.`);
  const senders = plugins.filter(plugin => plugin.lineSender);
  if (senders.length > 1) problems.push(`more than one plugin provides lineSender: ${senders.map(plugin => plugin.name).join(", ")}.`);
  const idleChecks = plugins.filter(plugin => plugin.idleCheck);
  if (idleChecks.length > 1) problems.push(`more than one plugin provides idleCheck: ${idleChecks.map(plugin => plugin.name).join(", ")}.`);
  const histories = plugins.filter(plugin => plugin.doneHistory);
  if (histories.length > 1) problems.push(`more than one plugin provides doneHistory: ${histories.map(plugin => plugin.name).join(", ")}.`);
  return { plugins, problems };
}

export function doneHistoryIn(loaded: Plugins): DoneHistory | undefined {
  const providers = loaded.plugins.filter(plugin => plugin.doneHistory);
  return providers.length === 1 ? providers[0].doneHistory : undefined;
}

export function errorActionIn(loaded: Plugins): { ok: true; plugin: Plugin; action: ErrorAction } | { ok: false; why: string } {
  const offering = loaded.plugins.filter((plugin) => plugin.errorAction);
  if (offering.length > 1) return { ok: false, why: `more than one plugin offers an error action: ${offering.map((plugin) => plugin.name).join(", ")}.` };
  if (!offering.length) return { ok: false, why: loaded.problems[0] ?? `no plugin in ${pluginsDir()} offers an error action.` };
  return { ok: true, plugin: offering[0], action: offering[0].errorAction! };
}

export function cliCommandIn(loaded: Plugins, name: string): { ok: true; plugin: Plugin; cli: PluginCli } | { ok: false; why: string } {
  const offering = loaded.plugins.filter((plugin) => plugin.cli?.name === name);
  if (offering.length > 1) return { ok: false, why: `more than one plugin provides "passe ${name}": ${offering.map((plugin) => plugin.name).join(", ")}.` };
  if (!offering.length) return { ok: false, why: loaded.problems[0] ?? `no plugin in ${pluginsDir()} provides "passe ${name}".` };
  return { ok: true, plugin: offering[0], cli: offering[0].cli! };
}

export function bundledAskCards(dir = pluginsDir()): Plugin[] {
  return [
    { name: "done-card", dir: "bundled:done-card", askCard: doneCard, keys: bundledKeys(dir, "done-card", doneCardSettings.keys) },
  ];
}

function bundledKeys(dir: string, name: string, defaults: Keymap): Keymap {
  try {
    const own = userSettings(dir, name) as { keys?: unknown } | undefined;
    const keys = keymapOf(own?.keys);
    return keys && typeof keys !== "string" ? { ...defaults, ...keys } : defaults;
  } catch {
    return defaults;
  }
}

export const bundledPalette: Plugin = {
  name: "palette",
  dir: "bundled:palette",
  commands: paletteCommands,
  commandKeys: commandKeysOf(paletteSettings.commands) as ActionKeys,
  palette: bundledPaletteProvider,
  values: paletteSettings,
};

export function paletteIn(loaded: Plugins, bundled: Plugin = bundledPalette): { plugin: Plugin & { palette: PluginPalette }; problem?: string } {
  const offering = loaded.plugins.filter((plugin): plugin is Plugin & { palette: PluginPalette } => Boolean(plugin.palette));
  const fallback = bundled as Plugin & { palette: PluginPalette };
  if (offering.length > 1) return { plugin: fallback, problem: `more than one plugin provides the palette: ${offering.map((plugin) => plugin.name).join(", ")}.` };
  return { plugin: offering[0] ?? fallback };
}

export function paletteProvider(loaded: Plugins, bundled: Plugin = bundledPalette): { name: string; palette: PluginPalette; settings: unknown; problem?: string } {
  const { plugin, problem } = paletteIn(loaded, bundled);
  return { name: plugin.name, palette: plugin.palette, settings: plugin.values, ...(problem && { problem }) };
}

export function commandSourcesIn(loaded: Plugins, bundled: Plugin = bundledPalette): CommandSource[] {
  const palette = paletteIn(loaded, bundled).plugin;
  const plugins = palette === bundled ? [bundled, ...loaded.plugins] : loaded.plugins;
  return plugins.flatMap((plugin) => plugin.commands ? [{ name: plugin.name, commands: plugin.commands, ...(plugin.commandKeys && { keys: plugin.commandKeys }) }] : []);
}

export function idleCheckIn(loaded: Plugins): { plugin: Plugin; idleCheck: PluginIdleCheck } | undefined {
  const offering = loaded.plugins.filter(plugin => plugin.idleCheck);
  if (offering.length !== 1) return undefined;
  return { plugin: offering[0], idleCheck: offering[0].idleCheck! };
}

export function askCardIn(loaded: Plugins, kind: string, bundled: readonly Plugin[] = []): { ok: true; plugin: Plugin; askCard: PluginAskCard } | { ok: false; why: string } {
  const offering = loaded.plugins.filter((plugin) => plugin.askCard?.kind === kind);
  if (offering.length > 1) return { ok: false, why: `more than one plugin handles "${kind}" cards: ${offering.map((plugin) => plugin.name).join(", ")}.` };
  const fallback = bundled.find((plugin) => plugin.askCard?.kind === kind);
  if (!offering.length && fallback) return { ok: true, plugin: fallback, askCard: fallback.askCard! };
  if (!offering.length) return { ok: false, why: loaded.problems[0] ?? `no plugin in ${pluginsDir()} handles "${kind}" cards.` };
  return { ok: true, plugin: offering[0], askCard: offering[0].askCard! };
}

export const bundledCompose: Plugin = {
  name: "compose",
  dir: "bundled:compose",
  composeCard: bundledComposeCard,
  composeKeys: actionKeysOf(composeSettings.keys, composeActions) as ActionKeys,
};

export function composeCardIn(loaded: Plugins, bundled: Plugin = bundledCompose): ComposeCard {
  const offering = loaded.plugins.filter((plugin) => plugin.composeCard);
  const fallback = { plugin: bundled.name, keys: bundled.composeKeys ?? {} };
  if (offering.length > 1) return { ...fallback, trouble: `more than one plugin offers the new task card: ${offering.map((plugin) => plugin.name).join(", ")}. Passe shows its own.` };
  const one = offering[0];
  if (!one) return fallback;
  return { plugin: one.name, page: join(one.dir, one.composeCard!.page), keys: one.composeKeys ?? {} };
}

export const bundledPanes: Plugin[] = [
  { name: "activity", dir: "bundled:activity", pane: activityPane, paneSettings: paneSettingsOf(activitySettings.pane) as PaneSettings },
  { name: "log-shelf", dir: "bundled:log-shelf", pane: logShelfPane, paneSettings: paneSettingsOf(logShelfSettings.pane) as PaneSettings },
  { name: "line", dir: "bundled:line", pane: linePane, paneSettings: paneSettingsOf(lineSettings.pane) as PaneSettings },
];

function ownPaneSettings(dir: string): PaneSettings | string | undefined {
  let settings: unknown;
  try {
    settings = pluginSettings(dir);
  } catch (e) {
    return `plugin.json is not JSON: ${e instanceof Error ? e.message : String(e)}`;
  }
  if (!settings || typeof settings !== "object" || !("pane" in settings)) return undefined;
  return paneSettingsOf((settings as { pane: unknown }).pane);
}

export function panesIn(loaded: Plugins, bundled: readonly Plugin[] = bundledPanes, dir = pluginsDir()): { panes: FramedPane[]; problems: string[] } {
  const problems: string[] = [];
  const panes: FramedPane[] = [];
  const replaced = new Set(loaded.plugins.filter((plugin) => plugin.pane).map((plugin) => plugin.name));
  for (const plugin of bundled) {
    if (replaced.has(plugin.name) || !plugin.pane || !plugin.paneSettings) continue;
    let settings = plugin.paneSettings;
    const changed = ownPaneSettings(join(dir, plugin.name));
    if (typeof changed === "string") problems.push(`plugin ${plugin.name}: ${changed} Passe keeps its default.`);
    else if (changed) settings = changed;
    panes.push({ name: plugin.name, url: plugin.pane.page, ...settings });
  }
  for (const plugin of loaded.plugins) {
    if (plugin.paneTrouble) problems.push(`plugin ${plugin.name}: ${plugin.paneTrouble}`);
    if (!plugin.pane || !plugin.paneSettings) continue;
    const { page } = plugin.pane;
    const url = page.startsWith(uiPagePrefix) ? page : pathToFileURL(join(plugin.dir, page)).href;
    panes.push({ name: plugin.name, url, ...plugin.paneSettings });
  }
  return { panes, problems };
}

export function activityPluginsIn(loaded: Plugins): { plugin: Plugin; activity: PluginActivity }[] {
  return loaded.plugins
    .filter((plugin): plugin is Plugin & { activity: PluginActivity } => Boolean(plugin.activity))
    .map((plugin) => ({ plugin, activity: plugin.activity }));
}

export function lineNavigationIn(loaded: Plugins): { ok: true; plugin: Plugin; lineNavigation: PluginLineNavigation } | { ok: false; why: string } {
  const offering = loaded.plugins.filter((plugin) => plugin.lineNavigation);
  if (offering.length > 1) return { ok: false, why: `more than one plugin provides line navigation: ${offering.map((plugin) => plugin.name).join(", ")}.` };
  if (!offering.length) return { ok: false, why: loaded.problems[0] ?? `no plugin in ${pluginsDir()} provides line navigation.` };
  return { ok: true, plugin: offering[0], lineNavigation: offering[0].lineNavigation! };
}

export function lineSenderIn(loaded: Plugins) {
  const providers = loaded.plugins.filter(plugin => plugin.lineSender);
  if (providers.length !== 1) return undefined;
  const provide = providers[0].lineSender!;
  return (onScreen: OnScreen): LineSender | undefined => {
    try {
      const value = provide({ ...onScreen });
      if (!value || typeof value !== "object") return undefined;
      const { label, inlineGroup } = value as Partial<LineSender>;
      if (typeof label !== "string" || !label.trim()) return undefined;
      if (inlineGroup !== undefined && typeof inlineGroup !== "string") return undefined;
      return { label, inlineGroup };
    } catch {
      return undefined;
    }
  };
}

export function lineSwitcherIn(loaded: Plugins): LineSwitcher | string | undefined {
  const providers = loaded.plugins.filter(plugin => plugin.lineSwitcher);
  if (providers.length > 1) return `More than one plugin provides a line switcher: ${providers.map(plugin => plugin.name).join(", ")}.`;
  return providers[0]?.lineSwitcher;
}

export function pluginSkillDirs(dir = pluginsDir()): PluginSkillDir[] {
  if (!existsSync(dir)) return [];
  const found: PluginSkillDir[] = [];
  for (const name of readdirSync(dir).sort()) {
    if (name.startsWith(".")) continue;
    const pluginDir = join(dir, name);
    const skillsDir = join(pluginDir, "skills");
    if (!existsSync(join(pluginDir, "index.ts")) || !existsSync(skillsDir)) continue;
    found.push({
      name,
      pluginDir,
      skillsDir,
    });
  }
  return found;
}

export function offeredOf(action: ErrorAction): OfferedAction {
  return { label: action.label, ...(action.key && { key: action.key }) };
}
