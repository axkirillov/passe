import { sourceIn } from "./request-source.ts";
import { existsSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { inspect } from "node:util";

import { askCard as doneCard } from "../plugins/done-card/index.ts";
import doneCardSettings from "../plugins/done-card/plugin.json" with { type: "json" };
import { commands as paletteCommands, palette as bundledPaletteProvider } from "../plugins/palette/index.ts";
import paletteSettings from "../plugins/palette/plugin.json" with { type: "json" };
import { pane as activityPane } from "../plugins/activity/index.ts";
import activitySettings from "../plugins/activity/plugin.json" with { type: "json" };
import { rowActionsWith, type RowActionsSettings } from "../plugins/row-actions/index.ts";
import rowActionsSettings from "../plugins/row-actions/plugin.json" with { type: "json" };

import { doneHistoryOf } from "./done.ts";
import { paneSettingsOf, type FramePane } from "./frame.ts";
import { commandKeysOf, pluginCommandsOf, type CommandSource } from "./commands.ts";
import { paletteOf } from "./palette.ts";
import { panelFileIn, panelOf, type PluginPanel } from "./panels.ts";
import { settingsEditorOf } from "./settings-editor-api.ts";
import { taskHome } from "./paths.ts";
import { initFileBeside, pluginFolders, type PluginFolders } from "./init-script.ts";
import { fileStamp, Generation, markBroken, moduleUrl, moduleVersion, pinnedFor } from "./plugin-modules.ts";
import type { WaitingPlugin } from "./waiting-api.ts";
import { readSchema, replaces, schemaProblems, settingsFileOf, userSettings } from "./plugin-settings.ts";
import type { PluginPullRequests, PluginWorkflows, WakeCondition } from "./plugin-api.ts";
import { workflowsOf } from "./workflows-api.ts";
import { actionKeysOf, type ActionKeys } from "./keymap.ts";
import {
  type AskCardFace, type DoneHistory, type ErrorAction, type InboxSource, type Keymap, type LineButton, type LineGroup, type LineRowRef, type LineSender,
  type LineNavigationAction, type LineNavigationGroup, type LineNavigationKeyEvent, type LineNavigationKeys,
  type LineNavigationRow, type LineNavigationState, type OnScreen, type PaneSettings, type PluginActivity, type PluginAskCard,
  type PluginCli, type PluginCommand, type PluginComposer, type PluginDiffReview, type PluginIdleCheck, type PluginNamedPicks, type PluginPrices, type LineContribution, type PluginLine, type PluginPalette, type PluginPane, type PluginRowActions, type PluginSkillDir, type RowMenuItem,
  type SettingsCheck, type SettingsEditor, type UsageProvider,
} from "./plugin-api.ts";
export type {
  ActivityUpdate, AskCardActivity, AskCardButton, AskCardContext, AskCardFace, AskCardInstance, AskCardPrompt,
  AskCardResult, AskCardRunResult, AskCardSession, EndTarget, ErrorAction, HandledErrors, IdleCheckApi, IdleNudge, IdleSession,
  Keymap, LineButton, LineButtonFace, LineGroup, LineNavigationAction, LineNavigationGroup, LineNavigationKeyEvent, LineNavigationKeys,
  LineNavigationRow, LineNavigationState, LineRowRef, LineSender, PluginActivity, PluginActivityApi, PluginApi, PluginAskCard, PluginAskOptions,
  PluginCli, PluginCliApi, PluginComposer, DiffReviewContext, DiffReviewOptions, DiffReviewResult, PluginDiffReview, PluginIdleCheck, PluginNamedPicks, NamedPick, PluginPrices, ModelPrice, PasseInit, PluginLine, PluginLineNavigation, PluginPane, PluginRowActions, PluginSkillDir,
  RowMenuItem,
} from "./plugin-api.ts";

function lineButtonOf(value: unknown): LineButton | string | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object") return "lineButton must be an object.";
  const { group, label, run } = value as Partial<LineButton>;
  if (typeof group !== "string" || !group) return "lineButton.group must name a group of the line.";
  if (typeof label !== "string" || !label.trim()) return "lineButton needs a label.";
  if (typeof run !== "function") return "lineButton needs a run function.";
  return { group, label, run };
}

export const composerActions = ["open-task", "open-inbox", "start", "newline", "hold", "cancel", "up", "down", "less", "more", "erase", "edit", "remove", "models"] as const;
export type Composer = { plugin: string; page?: string; keys: ActionKeys; task?: string; trouble?: string };
export type FramedPane = FramePane & { url: string };
export type Plugin = {
  name: string;
  dir: string;
  keys?: Keymap;
  commands?: PluginCommand[];
  commandKeys?: ActionKeys;
  palette?: PluginPalette;
  values?: unknown;
  composer?: PluginComposer;
  composerKeys?: ActionKeys;
  pane?: PluginPane;
  paneSettings?: PaneSettings;
  paneTrouble?: string;
  doneHistory?: DoneHistory;
  pullRequests?: PluginPullRequests;
  inboxSource?: InboxSource;
  errorAction?: ErrorAction;
  cli?: PluginCli[];
  askCard?: PluginAskCard;
  diffReview?: PluginDiffReview;
  activity?: PluginActivity;
  line?: PluginLine;
  requests?: import("./plugin-api.ts").RequestSource;
  lineContribution?: LineContribution;
  rowActions?: PluginRowActions;
  lineButton?: LineButton;
  usage?: UsageProvider;
  panel?: PluginPanel;
  panelFile?: string;
  idleCheck?: PluginIdleCheck;
  workflows?: PluginWorkflows;
  namedPicks?: PluginNamedPicks;
  prices?: PluginPrices;
  waiting?: WaitingPlugin;
  wakeCondition?: WakeCondition;
  settings?: { configured?: boolean; schema: object; check?: SettingsCheck };
  settingsEditor?: SettingsEditor;
  skillsDir?: string;
};
export type Plugins = { plugins: Plugin[]; problems: string[] };
export type OfferedAction = { label: string; key?: string };

const slugPattern = /^[a-z][a-z0-9-]*$/;
const activityHooks = ["onReady", "onStop", "onPost", "onAction", "onDismiss", "onErrorHandled", "onTaskDone"] as const;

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

function cliOf(value: unknown): PluginCli[] | string | undefined {
  if (value === undefined) return undefined;
  const all = Array.isArray(value) ? value : [value];
  if (!all.length) return "cli must name at least one command.";
  const commands: PluginCli[] = [];
  for (const one of all) {
    const command = commandOf(one);
    if (typeof command === "string") return command;
    if (commands.some(known => known.name === command.name)) return `cli names "passe ${command.name}" twice.`;
    commands.push(command);
  }
  return commands;
}

function commandOf(value: unknown): PluginCli | string {
  if (!value || typeof value !== "object") return "cli must be an object or a list of them.";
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

function diffReviewOf(value: unknown): PluginDiffReview | string | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object" || typeof (value as Record<string, unknown>).open !== "function") return "diffReview needs an open function.";
  return value as PluginDiffReview;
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

function settingsPane(dir: string, configured?: unknown): PaneSettings | string {
  const own = ownPaneSettings(dir, configured);
  if (own !== undefined) return own;
  const schema = readSchema(dir);
  const fields = typeof schema === "object" ? (schema as { properties?: { pane?: { default?: unknown } } }).properties : undefined;
  return paneSettingsOf(fields?.pane?.default);
}

function composerOf(value: unknown, dir: string): PluginComposer | string | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object") return "composer must be an object.";
  const { page } = value as Record<string, unknown>;
  if (typeof page !== "string" || !page.endsWith(".html")) return "composer.page must name an .html file in the plugin's folder.";
  const inside = relative(dir, join(dir, page));
  if (isAbsolute(page) || inside.startsWith("..")) return "composer.page must stay inside the plugin's folder.";
  if (!existsSync(join(dir, page))) return `composer.page ${page} does not exist.`;
  return { page };
}

function inboxSourceOf(value: unknown): InboxSource | string | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object") return "inboxSource must be an object.";
  const hooks = ["sync", "priority", "blocked", "take", "issueLink"] as const;
  const source = value as InboxSource;
  for (const hook of hooks) {
    if (source[hook] !== undefined && typeof source[hook] !== "function") return `inboxSource.${hook} must be a function.`;
  }
  return hooks.some(hook => source[hook]) ? source : "inboxSource needs a sync, priority, blocked, take or issueLink function.";
}

function activityOf(value: unknown): PluginActivity | string | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object") return "activity must be an object.";
  const record = value as Record<string, unknown>;
  if (record.retryTaskDone !== undefined && typeof record.retryTaskDone !== "boolean") return "activity.retryTaskDone must be a boolean.";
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

function namedPicksOf(value: unknown): PluginNamedPicks | string | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object") return "namedPicks must be an object.";
  if (typeof (value as Record<string, unknown>).picks !== "function") return "namedPicks needs a picks function.";
  return value as PluginNamedPicks;
}

function pricesOf(value: unknown): PluginPrices | string | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object") return "prices must be an object.";
  if (typeof (value as Record<string, unknown>).prices !== "function") return "prices needs a prices function.";
  return value as PluginPrices;
}

const lineHooks = ["filters", "sender", "navigation"] as const;
const retired = ["lineFilters", "lineSender", "lineNavigation"] as const;

function lineOf(value: unknown): PluginLine | string | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object") return "line must be an object.";
  const record = value as Record<string, unknown>;
  if (typeof record.groups !== "function") return "line needs a groups function.";
  for (const hook of lineHooks) {
    if (record[hook] !== undefined && typeof record[hook] !== "function") return `line.${hook} must be a function.`;
  }
  return value as PluginLine;
}

function rowActionsOf(value: unknown): PluginRowActions | string | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object") return "rowActions must be an object.";
  const record = value as Record<string, unknown>;
  if (typeof record.session !== "function" || typeof record.parked !== "function") return "rowActions needs session and parked functions.";
  if (record.expo !== undefined && typeof record.expo !== "function") return "rowActions.expo must be a function.";
  return value as PluginRowActions;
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

function settingsComposerKeys(dir: string, configured?: unknown): ActionKeys | string {
  const { values, problem } = valuesOf(dir, configured);
  if (problem) return problem;
  const schema = readSchema(dir);
  const fields = typeof schema === "object" ? (schema as { properties?: { keys?: { default?: unknown } } }).properties : undefined;
  const defaults = actionKeysOf(fields?.keys?.default, composerActions);
  if (typeof defaults === "string") return defaults;
  const own = actionKeysOf(settingsField(values, "keys"), composerActions);
  return typeof own === "string" ? own : { ...defaults, ...own };
}

function valuesOf(dir: string, configured?: unknown): { values?: unknown; problem?: string } {
  if (configured !== undefined) return { values: configured };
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

function settingsOf(dir: string, check: unknown, configured?: unknown): Plugin["settings"] | string | undefined {
  if (check !== undefined && typeof check !== "function") return "checkSettings must be a function.";
  const schema = readSchema(dir);
  if (schema === undefined) return check ? "checkSettings needs a settings.schema.json beside index.ts." : undefined;
  if (typeof schema === "string") return schema;
  let value: unknown;
  try {
    value = configured === undefined ? pluginSettings(dir) : configured;
  } catch (e) {
    return `plugin.json is not JSON: ${e instanceof Error ? e.message : String(e)}`;
  }
  if (value !== undefined) {
    const problems = schemaProblems(schema, value);
    if (problems.length) return `${configured === undefined ? "plugin.json" : "init.ts"}: ${problems.join(" ")}`;
  }
  return { schema, ...(configured !== undefined && { configured: true }), ...(check ? { check: check as SettingsCheck } : {}) };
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

export function pluginsStamp(dir = pluginsDir(), init = initFileBeside(dir)): string {
  const stamps: string[] = [];
  const { folders, generation } = pluginFolders(dir, init);
  if (pinnedFor(init)) return [generation.id, ...folders.map(folder => `${folder.name}:${fileStamp(join(folder.dir, "plugin.json"))}`)].join(",");
  const initStat = statSync(init, { throwIfNoEntry: false });
  if (initStat) stamps.push(`init:${initStat.mtimeMs}`);
  for (const { name, dir: folder } of folders) {
    try {
      const panel = panelFileIn(folder);
      const settings = statSync(join(folder, "plugin.json"), { throwIfNoEntry: false });
      stamps.push(`${name}:${statSync(join(folder, "index.ts")).mtimeMs}:${settings?.mtimeMs ?? ""}${panel ? `:${statSync(panel).mtimeMs}` : ""}`);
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

const codeKeys = new WeakMap<Plugin, string>();

const loadedFrom = new WeakMap<Plugins, number>();

export function generationOf(loaded: Plugins): number | undefined {
  return loadedFrom.get(loaded);
}

export function codeKeyOf(plugin: Plugin): string {
  return codeKeys.get(plugin) ?? "";
}

type ModuleLoad = (url: string) => Promise<Record<string, unknown>>;

export async function loadPlugins(dir = pluginsDir(), load: ModuleLoad = (url) => import(url), init = initFileBeside(dir)): Promise<Plugins> {
  return loadSelected(pluginFolders(dir, init), load);
}

export async function loadSelected({ folders, problems, generation = new Generation() }: PluginFolders, load: ModuleLoad = (url) => import(url)): Promise<Plugins> {
  const plugins: Plugin[] = [];
  for (const { name, dir: pluginDir, settings } of folders) {
    const plugin = await loadFolder(name, pluginDir, load, problems, generation, settings);
    if (plugin) plugins.push(plugin);
  }
  const lines = plugins.filter(plugin => plugin.line);
  if (lines.length > 1) problems.push(`more than one plugin provides the line: ${lines.map(plugin => plugin.name).join(", ")}. Choose one in init.ts.`);
  const rowActionPlugins = plugins.filter(plugin => plugin.rowActions);
  if (rowActionPlugins.length > 1) problems.push(`more than one plugin provides rowActions: ${rowActionPlugins.map(plugin => plugin.name).join(", ")}. Passe uses its own.`);
  const idleChecks = plugins.filter(plugin => plugin.idleCheck);
  if (idleChecks.length > 1) problems.push(`more than one plugin provides idleCheck: ${idleChecks.map(plugin => plugin.name).join(", ")}.`);
  const runners = plugins.filter(plugin => plugin.workflows);
  if (runners.length > 1) problems.push(`more than one plugin provides workflows: ${runners.map(plugin => plugin.name).join(", ")}.`);
  const sources = plugins.filter(plugin => plugin.requests);
  if (sources.length > 1) problems.push("Choose one request source. Found " + sources.map(plugin => plugin.name).join(", "));
  const reviewers = plugins.filter(plugin => plugin.diffReview);
  if (reviewers.length > 1) problems.push(`more than one plugin provides diffReview: ${reviewers.map(plugin => plugin.name).join(", ")}.`);
  const pickers = plugins.filter(plugin => plugin.namedPicks);
  if (pickers.length > 1) problems.push(`more than one plugin provides namedPicks: ${pickers.map(plugin => plugin.name).join(", ")}.`);
  const pricers = plugins.filter(plugin => plugin.prices);
  if (pricers.length > 1) problems.push(`more than one plugin provides prices: ${pricers.map(plugin => plugin.name).join(", ")}. Costs are not shown.`);
  const waitings = plugins.filter(plugin => plugin.waiting);
  if (waitings.length > 1) problems.push(`more than one plugin provides waiting: ${waitings.map(plugin => plugin.name).join(", ")}; passe uses its own.`);
  const links = plugins.filter(plugin => plugin.pullRequests);
  if (links.length > 1) problems.push(`more than one plugin provides pullRequests: ${links.map(plugin => plugin.name).join(", ")}.`);
  const histories = plugins.filter(plugin => plugin.doneHistory);
  if (histories.length > 1) problems.push(`more than one plugin provides doneHistory: ${histories.map(plugin => plugin.name).join(", ")}.`);
  const loaded = { plugins, problems };
  loadedFrom.set(loaded, generation.id);
  return loaded;
}

async function loadFolder(name: string, pluginDir: string, load: ModuleLoad, problems: string[], generation: Generation, configured?: unknown): Promise<Plugin | undefined> {
  const entry = join(pluginDir, "index.ts");
  try {
    const codeKey = `${moduleVersion(generation, entry)}:${configured === undefined ? "" : inspect(configured, { depth: Infinity })}`;
    let module = await load(moduleUrl(generation, entry)).catch((error: unknown) => {
      markBroken(generation, entry);
      throw error;
    });
    if (configured !== undefined && module.configure !== undefined) {
      if (typeof module.configure !== "function") throw new Error("configure must be a function.");
      const provided = await module.configure(configured);
      if (!provided || typeof provided !== "object" || Array.isArray(provided)) throw new Error("configure(settings) must return the plugin exports.");
      module = provided;
    }
    const errorAction = errorActionOf(module.errorAction);
    const cli = cliOf(module.cli);
    const pullRequests = module.pullRequests;
    if (pullRequests !== undefined && typeof pullRequests !== "function") problems.push(`plugin ${name}: pullRequests must be a function.`);
    const askCard = askCardOf(module.askCard);
    const diffReview = diffReviewOf(module.diffReview);
    if (typeof diffReview === "string") problems.push(`plugin ${name}: ${diffReview}`);
    if (module.composeCard !== undefined) problems.push(`plugin ${name}: composeCard is now composer; see plugins/composer/README.md.`);
    const composer = composerOf(module.composer, pluginDir);
    if (typeof composer === "string") problems.push(`plugin ${name}: ${composer}`);
    const composerKeys = composer && typeof composer !== "string" ? settingsComposerKeys(pluginDir, configured) : undefined;
    if (typeof composerKeys === "string") problems.push(`plugin ${name}: ${composerKeys}`);
    const pane = paneOf(module.pane, pluginDir);
    const paneSettings = pane && typeof pane !== "string" ? settingsPane(pluginDir, configured) : undefined;
    const paneTrouble = typeof pane === "string" ? pane : typeof paneSettings === "string" ? paneSettings : undefined;
    if (paneTrouble) problems.push(`plugin ${name}: ${paneTrouble}`);
    const activity = activityOf(module.activity);
    const history = doneHistoryOf(module.doneHistory);
    if (typeof history === "string") problems.push(`plugin ${name}: ${history}`);
    const inboxSource = inboxSourceOf(module.inboxSource);
    if (typeof inboxSource === "string") problems.push(`plugin ${name}: ${inboxSource}`);
    const requests = sourceIn(pluginDir, generation);
    const contribution = module.lineContribution as LineContribution | undefined;
    if (contribution !== undefined && (!contribution || typeof contribution !== "object"
      || (contribution.groups === undefined && contribution.sender === undefined)
      || (contribution.groups !== undefined && typeof contribution.groups !== "function")
      || (contribution.sender !== undefined && typeof contribution.sender !== "function"))) {
      throw new Error("lineContribution needs a groups or sender function.");
    }
    const line = lineOf(module.line);
    if (typeof line === "string") problems.push(`plugin ${name}: ${line}`);
    for (const old of retired) {
      if (module[old] !== undefined) problems.push(`plugin ${name}: ${old} is now a setting of the line plugin; see plugins/line/README.md.`);
    }
    if (module.lineSwitcher !== undefined || (module.line as { switcher?: unknown } | undefined)?.switcher !== undefined) {
      problems.push(`plugin ${name}: Switch to is now the switchTo setting of the row-actions plugin; see plugins/row-actions/README.md.`);
    }
    const rowActions = rowActionsOf(module.rowActions);
    if (typeof rowActions === "string") problems.push(`plugin ${name}: ${rowActions}`);
    const idleCheck = idleCheckOf(module.idleCheck);
    if (typeof idleCheck === "string") problems.push(`plugin ${name}: ${idleCheck}`);
    const workflows = workflowsOf(module.workflows);
    if (typeof workflows === "string") problems.push(`plugin ${name}: ${workflows}`);
    const namedPicks = namedPicksOf(module.namedPicks);
    if (typeof namedPicks === "string") problems.push(`plugin ${name}: ${namedPicks}`);
    const prices = pricesOf(module.prices);
    if (typeof prices === "string") problems.push(`plugin ${name}: ${prices}`);
    const condition = module.wakeCondition as WakeCondition | undefined;
    if (condition !== undefined && (!condition || typeof condition !== "object"
      || !["matches", "status", "row", "why", "message"].every(key => typeof Reflect.get(condition, key) === "function")
      || !["stopped", "abandoned", "offer"].every(key => Reflect.get(condition, key) === undefined || typeof Reflect.get(condition, key) === "function"))) {
      throw new Error("wakeCondition needs matches, status, row, why and message functions.");
    }
    const waiting = module.waiting;
    if (waiting !== undefined && typeof waiting !== "function") problems.push(`plugin ${name}: waiting must be a function that takes passe's waiting api.`);
    const lineButton = lineButtonOf(module.lineButton);
    if (typeof lineButton === "string") problems.push(`plugin ${name}: ${lineButton}`);
    const { usage } = module;
    const validUsage = usage !== null && typeof usage === "object" && "read" in usage && typeof usage.read === "function" && "watch" in usage && typeof usage.watch === "function";
    if (usage !== undefined && !validUsage) problems.push(`plugin ${name}: usage needs read and watch functions.`);
    if (typeof errorAction === "string") problems.push(`plugin ${name}: ${errorAction}`);
    if (typeof cli === "string") problems.push(`plugin ${name}: ${cli}`);
    if (typeof askCard === "string") problems.push(`plugin ${name}: ${askCard}`);
    if (typeof activity === "string") problems.push(`plugin ${name}: ${activity}`);
    const commands = pluginCommandsOf(module.commands);
    if (typeof commands === "string") problems.push(`plugin ${name}: ${commands}`);
    const palette = paletteOf(module.palette);
    if (typeof palette === "string") problems.push(`plugin ${name}: ${palette}`);
    const wantsValues = (askCard && typeof askCard !== "string") || (commands && typeof commands !== "string") || (palette && typeof palette !== "string");
    const { values, problem } = wantsValues || configured !== undefined ? valuesOf(pluginDir, configured) : {};
    if (problem) problems.push(`plugin ${name}: ${problem}`);
    let panel = panelOf(module.panel);
    const panelFile = panelFileIn(pluginDir);
    if (typeof panel === "string") problems.push(`plugin ${name}: ${panel}`);
    else if (panel && !panelFile) {
      problems.push(`plugin ${name}: panel needs a panel.ts or panel.js beside index.ts.`);
      panel = undefined;
    }
    const settings = settingsOf(pluginDir, module.checkSettings, configured);
    const settingsEditor = settingsEditorOf(module.settingsEditor);
    if (typeof settingsEditor === "string") problems.push(`plugin ${name}: ${settingsEditor}`);
    if (typeof settings === "string") problems.push(`plugin ${name}: ${settings}`);
    const keys = askCard && typeof askCard !== "string" ? keymapOf(settingsField(values, "keys")) : undefined;
    if (typeof keys === "string") problems.push(`plugin ${name}: ${keys}`);
    const commandKeys = commands && typeof commands !== "string" ? commandKeysOf(settingsField(values, "commands")) : undefined;
    if (typeof commandKeys === "string") problems.push(`plugin ${name}: ${commandKeys}`);
    const skills = join(pluginDir, "skills");
    const skillsDir = existsSync(skills) ? skills : undefined;
    const plugin: Plugin = {
      name,
      dir: pluginDir,
      ...(condition && { wakeCondition: condition }),
      ...(requests && { requests }),
      ...(keys && typeof keys !== "string" && { keys }),
      ...(commands && typeof commands !== "string" && { commands }),
      ...(commandKeys && typeof commandKeys !== "string" && { commandKeys }),
      ...(palette && typeof palette !== "string" && { palette }),
      ...(values !== undefined && { values }),
      ...(history && typeof history !== "string" && { doneHistory: history }),
      ...(errorAction && typeof errorAction !== "string" && { errorAction }),
      ...(typeof pullRequests === "function" && { pullRequests: pullRequests as PluginPullRequests }),
      ...(cli && typeof cli !== "string" && { cli }),
      ...(askCard && typeof askCard !== "string" && { askCard }),
      ...(diffReview && typeof diffReview !== "string" && { diffReview }),
      ...(composer && typeof composer !== "string" && { composer, composerKeys: typeof composerKeys === "object" ? composerKeys : {} }),
      ...(pane && typeof pane !== "string" && paneSettings && typeof paneSettings !== "string" && { pane, paneSettings }),
      ...(paneTrouble && { paneTrouble }),
      ...(activity && typeof activity !== "string" && { activity }),
      ...(inboxSource && typeof inboxSource !== "string" && { inboxSource }),
      ...(line && typeof line !== "string" && { line }),
      ...(contribution && { lineContribution: contribution }),
      ...(rowActions && typeof rowActions !== "string" && { rowActions }),
      ...(lineButton && typeof lineButton !== "string" && { lineButton }),
      ...(validUsage && { usage: usage as UsageProvider }),
      ...(panel && typeof panel !== "string" && { panel, panelFile }),
      ...(idleCheck && typeof idleCheck !== "string" && { idleCheck }),
      ...(workflows && typeof workflows !== "string" && { workflows }),
      ...(namedPicks && typeof namedPicks !== "string" && { namedPicks }),
      ...(prices && typeof prices !== "string" && { prices }),
      ...(typeof waiting === "function" && { waiting: waiting as WaitingPlugin }),
      ...(settings && typeof settings !== "string" && { settings }),
      ...(settingsEditor && typeof settingsEditor !== "string" && { settingsEditor }),
      ...(skillsDir && { skillsDir }),
    };
    codeKeys.set(plugin, codeKey);
    return plugin;
  } catch (e) {
    problems.push(`plugin ${name} did not load: ${e instanceof Error ? e.message : String(e)}`);
    return undefined;
  }
}

export function diffReviewIn(loaded: Plugins): PluginDiffReview | undefined {
  const providers = loaded.plugins.filter(plugin => plugin.diffReview);
  return providers.length === 1 ? providers[0].diffReview : undefined;
}

export function pullRequestsIn(loaded: Plugins): PluginPullRequests | undefined {
  const providers = loaded.plugins.filter(plugin => plugin.pullRequests);
  return providers.length === 1 ? providers[0].pullRequests : undefined;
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
  const offering = loaded.plugins.filter((plugin) => plugin.cli?.some(command => command.name === name));
  if (offering.length > 1) return { ok: false, why: `more than one plugin provides "passe ${name}": ${offering.map((plugin) => plugin.name).join(", ")}.` };
  if (!offering.length) return { ok: false, why: loaded.problems[0] ?? `no plugin in ${pluginsDir()} provides "passe ${name}".` };
  return { ok: true, plugin: offering[0], cli: offering[0].cli!.find(command => command.name === name)! };
}

export function workflowsIn(loaded: Plugins): { plugin: Plugin; workflows: PluginWorkflows } | undefined {
  const offering = loaded.plugins.filter(plugin => plugin.workflows);
  if (offering.length !== 1) return undefined;
  return { plugin: offering[0], workflows: offering[0].workflows! };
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

export function installedWaitingIn(loaded: Plugins): WaitingPlugin | undefined {
  const offering = loaded.plugins.filter(plugin => plugin.waiting);
  return offering.length === 1 ? offering[0].waiting : undefined;
}

export function idleCheckIn(loaded: Plugins): { plugin: Plugin; idleCheck: PluginIdleCheck } | undefined {
  const offering = loaded.plugins.filter(plugin => plugin.idleCheck);
  if (offering.length !== 1) return undefined;
  return { plugin: offering[0], idleCheck: offering[0].idleCheck! };
}

export function namedPicksIn(loaded: Plugins): { plugin: string; dir: string; namedPicks: PluginNamedPicks } | undefined {
  const offering = loaded.plugins.filter(plugin => plugin.namedPicks);
  if (offering.length !== 1) return undefined;
  return { plugin: offering[0].name, dir: offering[0].dir, namedPicks: offering[0].namedPicks! };
}

export function pricesIn(loaded: Plugins): { plugin: string; dir: string; prices: PluginPrices } | undefined {
  const offering = loaded.plugins.filter(plugin => plugin.prices);
  if (offering.length !== 1) return undefined;
  return { plugin: offering[0].name, dir: offering[0].dir, prices: offering[0].prices! };
}

export function settingsEditorIn(loaded: Plugins): { ok: true; plugin: Plugin; editor: SettingsEditor } | { ok: false; why: string } {
  const offering = loaded.plugins.filter((plugin) => plugin.settingsEditor);
  if (offering.length > 1) return { ok: false, why: `more than one plugin provides the settings editor: ${offering.map((plugin) => plugin.name).join(", ")}.` };
  const chosen = offering[0];
  if (!chosen) return { ok: false, why: `no plugin in ${pluginsDir()} provides a settings editor.` };
  return { ok: true, plugin: chosen, editor: chosen.settingsEditor! };
}

export function askCardIn(loaded: Plugins, kind: string, bundled: readonly Plugin[] = []): { ok: true; plugin: Plugin; askCard: PluginAskCard } | { ok: false; why: string } {
  const offering = loaded.plugins.filter((plugin) => plugin.askCard?.kind === kind);
  if (offering.length > 1) return { ok: false, why: `more than one plugin handles "${kind}" cards: ${offering.map((plugin) => plugin.name).join(", ")}.` };
  const fallback = bundled.find((plugin) => plugin.askCard?.kind === kind);
  if (!offering.length && fallback) return { ok: true, plugin: fallback, askCard: fallback.askCard! };
  if (!offering.length) return { ok: false, why: loaded.problems[0] ?? `no plugin in ${pluginsDir()} handles "${kind}" cards.` };
  return { ok: true, plugin: offering[0], askCard: offering[0].askCard! };
}

function composerTask(settings: unknown): { task?: string } {
  const task = settings && typeof settings === "object" ? (settings as { task?: unknown }).task : undefined;
  return typeof task === "string" && task ? { task } : {};
}

export function composerIn(loaded: Plugins): Composer {
  const offering = loaded.plugins.filter((plugin) => plugin.composer);
  const empty = { plugin: "", keys: {} };
  if (offering.length > 1) return { ...empty, trouble: `more than one plugin offers the composer: ${offering.map((plugin) => plugin.name).join(", ")}.` };
  const one = offering[0];
  if (!one) return empty;
  let own: unknown = one.values;
  if (own === undefined) try { own = pluginSettings(one.dir); } catch { own = undefined; }
  return { plugin: one.name, page: join(one.dir, one.composer!.page), keys: one.composerKeys ?? {}, ...composerTask(own) };
}

export const bundledPanes: Plugin[] = [
  { name: "activity", dir: "bundled:activity", pane: activityPane, paneSettings: paneSettingsOf(activitySettings.pane) as PaneSettings },
];

function ownPaneSettings(dir: string, configured?: unknown): PaneSettings | string | undefined {
  let settings: unknown;
  try {
    settings = configured === undefined ? pluginSettings(dir) : configured;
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

const ownSettings = new Map<string, { file: string; mtimeMs: number; settings: object }>();

function bundledSettingsOf<T extends object>(dir: string, name: string, defaults: T): T {
  const file = settingsFileOf(dir, name);
  const mtimeMs = statSync(file, { throwIfNoEntry: false })?.mtimeMs;
  if (mtimeMs === undefined || replaces(dir, name)) return defaults;
  const known = ownSettings.get(name);
  if (known?.file === file && known.mtimeMs === mtimeMs) return known.settings as T;
  let own: unknown;
  try {
    own = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    throw new Error(`${file} is not JSON: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!own || typeof own !== "object" || Array.isArray(own)) throw new Error(`${file} must hold an object.`);
  const settings = { ...defaults, ...own };
  ownSettings.set(name, { file, mtimeMs, settings });
  return settings;
}

export function lineIn(loaded: Plugins): { plugin: Plugin; line: PluginLine } | undefined {
  const offering = loaded.plugins.filter(plugin => plugin.line);
  if (offering.length !== 1) return undefined;
  const plugin = offering[0];
  const host = plugin.line!;
  const additions = loaded.plugins.flatMap(p => p.lineContribution ? [p.lineContribution] : []);
  if (!additions.length) return { plugin, line: host };
  return {
    plugin,
    line: {
      ...host,
      groups(view) {
        const groups = additions.flatMap(extra => extra.groups ? lineGroupsOf(extra.groups(view)) : []);
        return host.groups(view, groups);
      },
      sender(screen) {
        for (const extra of additions) {
          const caption = extra.sender?.(screen);
          if (caption) return host.sender ? host.sender(screen, caption) : caption;
        }
        return host.sender?.(screen);
      },
    },
  };
}

export function bundledRowActionsSettings(dir = pluginsDir()): RowActionsSettings {
  return bundledSettingsOf<RowActionsSettings>(dir, "row-actions", rowActionsSettings);
}

export const bundledRowActions: Plugin = { name: "row-actions", dir: "bundled:row-actions", rowActions: rowActionsWith(() => bundledRowActionsSettings()) };

export function rowActionsIn(loaded: Plugins, bundled: Plugin = bundledRowActions): { plugin: Plugin; rowActions: PluginRowActions } {
  const offering = loaded.plugins.filter(plugin => plugin.rowActions);
  const plugin = offering.length === 1 ? offering[0] : bundled;
  return { plugin, rowActions: plugin.rowActions! };
}

const menuKinds = new Set<string>(["separator", "note", "act", "submenu"]);

export function rowMenuOf(value: unknown): RowMenuItem[] {
  if (!Array.isArray(value)) throw new Error("a row menu must be a list of items.");
  return value.map((item: Partial<RowMenuItem> | null): RowMenuItem => {
    if (!item || typeof item.kind !== "string" || !menuKinds.has(item.kind)) throw new Error("Each row menu item needs a kind: separator, note, act or submenu.");
    if (item.kind === "separator") return { kind: "separator" };
    const { label } = item as { label?: unknown };
    if (typeof label !== "string") throw new Error(`A ${item.kind} item needs a label.`);
    if (item.kind === "note") return { kind: "note", label };
    const { key, checked } = item as { key?: unknown; checked?: unknown };
    const extra = { ...(typeof key === "string" && { key }), ...(typeof checked === "boolean" && { checked }) };
    if (item.kind === "submenu") return { kind: "submenu", label, items: rowMenuOf((item as { items?: unknown }).items), ...extra };
    const { act } = item as { act?: unknown };
    if (typeof act !== "string" || !act) throw new Error(`The item ${label} needs an act.`);
    return { kind: "act", label, act, ...extra };
  });
}

export function senderOf(line: PluginLine, onScreen: OnScreen): LineSender | undefined {
  try {
    const value = line.sender?.({ ...onScreen });
    if (!value || typeof value !== "object") return undefined;
    const { label, inlineGroup } = value as Partial<LineSender>;
    if (typeof label !== "string" || !label.trim()) return undefined;
    if (inlineGroup !== undefined && typeof inlineGroup !== "string") return undefined;
    return { label, inlineGroup };
  } catch {
    return undefined;
  }
}

const rowKinds = new Set<string>(["session", "expo", "scheduled", "parked", "lost"]);

export function lineGroupsOf(value: unknown): LineGroup[] {
  if (!Array.isArray(value)) throw new Error("line.groups must return a list of groups.");
  const seen = new Set<string>();
  return value.map((group: Partial<LineGroup> | null) => {
    if (!group || typeof group.id !== "string" || !group.id || typeof group.title !== "string" || typeof group.empty !== "string" || !Array.isArray(group.rows)) {
      throw new Error("Each line group needs an id, a title, an empty message and rows.");
    }
    if (seen.has(group.id)) throw new Error(`Repeated line group: ${group.id}.`);
    seen.add(group.id);
    const rows = group.rows.map((row: Partial<LineRowRef> | null) => {
      if (!row || typeof row.kind !== "string" || !rowKinds.has(row.kind) || typeof row.id !== "string") throw new Error(`Group ${group.id} has a row that is not a { kind, id } reference.`);
      return { kind: row.kind, id: row.id };
    });
    return { id: group.id, title: group.title, empty: group.empty, rows, ...(group.leaveWhenEmpty === true && { leaveWhenEmpty: true }) };
  });
}

export function pluginSkillDirs(dir = pluginsDir()): PluginSkillDir[] {
  return pluginFolders(dir).folders
    .filter(folder => existsSync(join(folder.dir, "skills")))
    .map(folder => ({ name: folder.name, pluginDir: folder.dir, skillsDir: join(folder.dir, "skills") }));
}

export function offeredOf(action: ErrorAction): OfferedAction {
  return { label: action.label, ...(action.key && { key: action.key }) };
}
