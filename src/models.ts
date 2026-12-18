import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";

import { bundledModels, firstHarness, profile, requireProfile, useProfiles, validHarnessId, type HarnessModel } from "./harness-models.ts";
import { taskHome } from "./paths.ts";

export const effortLabel = {
  off: "Off", minimal: "Minimal", low: "Low", medium: "Medium", high: "High", xhigh: "XHigh", max: "Max",
} as const;

export type EffortId = keyof typeof effortLabel;
export type ModelId = string;
export type Model = { id: ModelId; label: string; agent: string; spec: string; efforts: readonly EffortId[] };
export type Pinned = { agent: Model["agent"]; spec: string; effort: EffortId };
export type ExpoPick = Pinned & { interactive: boolean; folder?: string };
export type Catalog = { models: readonly Model[]; profiles?: HarnessModel[]; defaults: Record<string, ModelId>; expo: ExpoPick; editor: Pinned; aliases?: Readonly<Record<string, ModelPick>> };
export type ModelPick = { model: ModelId; effort: EffortId; chrome?: true };

export function parseCatalog(input: unknown): Catalog {
  if (!record(input) || !Array.isArray(input.models) || !record(input.defaults) || !record(input.expo) || !record(input.editor)) throw new Error("models, defaults, expo and editor are required.");
  if (Object.keys(input).some((key) => !["models", "defaults", "expo", "editor", "aliases"].includes(key))) throw new Error("unknown catalog field.");
  const models: Model[] = [];
  for (const value of input.models) {
    if (!record(value) || Object.keys(value).some((key) => !["id", "label", "agent", "spec", "efforts"].includes(key))) throw new Error("each model needs id, label, agent, spec and efforts only.");
    const { id, label, agent, spec, efforts } = value;
    if (typeof id !== "string" || !/^[a-z][a-z0-9_-]*$/.test(id) || models.some((model) => model.id === id)) throw new Error(`model id is invalid or duplicated: ${String(id)}.`);
    if (!validHarnessId(agent)) throw new Error(`model ${id} needs a harness ID.`);
    const plugin = requireProfile(agent);
    if (typeof label !== "string" || !label.trim()) throw new Error(`model ${id} needs a label.`);
    if (typeof spec !== "string" || !new RegExp(plugin.pattern).test(spec) || models.some((model) => model.agent === agent && model.spec === spec)) throw new Error(`model ${id} needs a unique ${agent} specification.`);
    if (!Array.isArray(efforts) || !efforts.length || efforts.some((effort) => (!plugin.efforts.includes(effort) || !Object.hasOwn(effortLabel, effort))) || new Set(efforts).size !== efforts.length) throw new Error(`model ${id} needs distinct supported ${agent} efforts.`);
    models.push({ id, label, agent, spec, efforts: [...efforts] });
  }
  if (!models.length) throw new Error("Add at least one model.");
  const { task, fixer, ...defaults } = input.defaults;
  for (const [agent, id] of Object.entries(defaults)) {
    if (!validHarnessId(agent) || !profile(agent)) throw new Error("unknown default.");
    if (!models.some(m => m.agent === agent && m.id === id)) throw new Error(`default ${agent} model must be in the catalog.`);
  }
  const aliases = input.aliases === undefined ? undefined : parseAliases(input.aliases, models);
  const validTarget = (value: unknown): value is string => typeof value === "string" && ((aliases && Object.hasOwn(aliases, value)) || models.some((model) => model.id === value));
  if (task !== undefined && !validTarget(task)) throw new Error("default task must name an alias or a model in the catalog.");
  if (fixer !== undefined && !validTarget(fixer)) throw new Error("default fixer must name an alias or a model in the catalog.");
  return { models, defaults: { ...defaults as Record<string, string>, ...(task !== undefined && { task }), ...(fixer !== undefined && { fixer }) }, expo: parseExpo(input.expo), editor: parsePinned(input.editor, "editor"), ...(aliases && { aliases }) };
}

function parseAliases(input: unknown, models: readonly Model[]): Record<string, ModelPick> {
  if (!record(input)) throw new Error("aliases must map names to model and effort.");
  return Object.fromEntries(Object.entries(input).map(([name, value]) => {
    if (!/^[A-Za-z][A-Za-z0-9_-]*(?: [A-Za-z0-9_-]+)*$/.test(name)) throw new Error(`invalid alias name: ${JSON.stringify(name)}. Use letters, digits, dashes, underscores or single spaces, starting with a letter.`);
    if (!record(value) || Object.keys(value).some((key) => key !== "model" && key !== "effort")) throw new Error(`alias ${name} needs model and effort only.`);
    const pick = supportedPick(value, models);
    if (!pick) throw new Error(`alias ${name} must name a catalog model ID and one of its listed efforts.`);
    return [name, pick];
  }));
}

function parseExpo(value: Record<string, unknown>): ExpoPick {
  const { interactive = true, folder, ...pinned } = value;
  if (typeof interactive !== "boolean") throw new Error("the expo's interactive must be true or false.");
  if (folder !== undefined && (typeof folder !== "string" || !(isAbsolute(folder) || folder.startsWith("~/")))) throw new Error("the expo's folder must be an absolute path or start with ~/.");
  return { ...parsePinned(pinned, "expo"), interactive, ...(folder !== undefined && { folder }) };
}

export function expoFolder(): string {
  const folder = configured?.expo.folder;
  if (!folder) return join(taskHome(), "expo");
  return folder.startsWith("~/") ? join(homedir(), folder.slice(2)) : resolve(folder);
}

function parsePinned(value: Record<string, unknown>, role: "expo" | "editor"): Pinned {
  if (Object.keys(value).some((key) => !["agent", "spec", "effort"].includes(key))) throw new Error(`the ${role} needs agent, spec and effort only.`);
  const { agent, spec, effort } = value;
  if (!validHarnessId(agent)) throw new Error(`the ${role} needs a harness ID.`);
  const plugin = requireProfile(agent);
  if (typeof spec !== "string" || !new RegExp(plugin.pattern).test(spec)) throw new Error(`the ${agent} ${role} needs a ${agent} specification.`);
  if (!plugin.efforts.includes(effort as EffortId)) throw new Error(`the ${agent} ${role} needs a supported ${agent} effort.`);
  return { agent, spec, effort: effort as EffortId };
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

let configured: Catalog | null = null;
export let models: readonly Model[] = [];

export function configureModels(input: unknown, available?: HarnessModel[]): void {
  const { profiles, ...data } = record(input) ? input : {};
  const entries = available ?? (Array.isArray(profiles) ? profiles as HarnessModel[] : bundledModels);
  useProfiles(entries);
  try {
    const next = input === null ? null : parseCatalog(available ? input : data);
    if (next && entries !== bundledModels) next.profiles = entries;
    configured = next;
    models = next?.models ?? [];
  } catch (error) {
    useProfiles(configured ? configured.profiles ?? bundledModels : entries);
    throw error;
  }
}

export function defaultHarness() {
  return models[0]?.agent ?? firstHarness();
}

export function catalog(): Catalog | null {
  return configured;
}

function loaded(): Catalog {
  if (!configured) throw new Error("Passe has no model catalog.");
  return configured;
}

export function defaultModelId(agent = defaultHarness()): ModelId {
  const id = loaded().defaults[agent] ?? models.find(m => m.agent === agent)?.id;
  if (!id) throw new Error(`No model is configured for ${agent}.`);
  return id;
}

export function expo(): ExpoPick {
  return loaded().expo;
}

export function editor(): Pinned {
  return loaded().editor;
}

export function editorName(): string {
  return configured?.editor.spec.split("/").at(-1) ?? "the editor";
}

export function modelFor(id: ModelId): Model {
  const model = models.find((entry) => entry.id === id);
  if (!model) throw new Error(`unknown model: ${id}.`);
  return model;
}

export function defaultPick(id: ModelId): ModelPick {
  return { model: id, effort: modelFor(id).efforts[0] };
}

export function targetPick(target?: string): ModelPick {
  if (!target) return defaultPick(defaultModelId());
  return modelAlias(target) ?? defaultPick(target);
}

export function modelAliases(): [string, ModelPick][] {
  return Object.entries(configured?.aliases ?? {});
}

export function modelAlias(name: string): ModelPick | undefined {
  const aliases = configured?.aliases;
  return aliases && Object.hasOwn(aliases, name) ? aliases[name] : undefined;
}

export function modelPick(value: unknown): ModelPick | null {
  return record(value) ? supportedPick(value, models) : null;
}

function supportedPick(value: Record<string, unknown>, models: readonly Model[]): ModelPick | null {
  const model = models.find((entry) => entry.id === value.model);
  if (!model || !model.efforts.includes(value.effort as EffortId)) return null;
  return { model: model.id, effort: value.effort as EffortId };
}

export function pickFlags(pick: ModelPick): string[] {
  const model = modelFor(pick.model);
  return ["--model", model.spec, requireProfile(model.agent).effortFlag, pick.effort, ...(pick.chrome ? ["--chrome"] : [])];
}

export function pickFromAct(act: string): ModelPick | null {
  const [kind, model, effort, extra] = act.split(":");
  if (kind !== "move" || (extra !== undefined && extra !== "chrome")) return null;
  const pick = modelPick({ model, effort });
  return pick && extra === "chrome" && requireProfile(modelFor(pick.model).agent).chrome ? { ...pick, chrome: true } : pick;
}

const injected = (globalThis as { passe?: { modelCatalog?: unknown } }).passe?.modelCatalog;
if (injected !== undefined) configureModels(injected);
