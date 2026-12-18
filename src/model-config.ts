import { readFileSync } from "node:fs";
import { join } from "node:path";

import { harnessProfiles, harnessSettings, type HarnessSettings } from "./harness-plugins.ts";
import { tilde } from "./about.ts";
import { catalog, configureModels, modelPick, type ModelPick } from "./models.ts";
import { taskHome } from "./paths.ts";

export function modelConfigFile(): string {
  return join(taskHome(), "models.json");
}

export const noModels = "No harness has a model yet. Add one in Task ▸ Plugin Settings.";

let trouble: string | null = null;

export function modelsTrouble(): string | null {
  return catalog() ? null : trouble;
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function readJson(file: string, missing: unknown): unknown {
  let text: string;
  try { text = readFileSync(file, "utf8"); }
  catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return missing;
    throw new Error(`${tilde(file)} could not be read: ${e instanceof Error ? e.message : String(e)}`);
  }
  try { return JSON.parse(text); }
  catch (e) { throw new Error(`${tilde(file)}: ${e instanceof Error ? e.message : String(e)}`); }
}

export function harnessCatalogPart(owner: HarnessSettings, value: unknown): { models: unknown[]; default?: unknown } {
  if (!record(value)) throw new Error(`${tilde(owner.file)} must hold an object.`);
  const { models = [], default: chosen } = value;
  if (!Array.isArray(models)) throw new Error(`${tilde(owner.file)}: models must be a list.`);
  return { models: models.map((model) => record(model) ? { ...model, agent: owner.id } : model), ...(chosen !== undefined && { default: chosen }) };
}

const ownSettings = (owner: HarnessSettings) => readJson(owner.file, owner.defaults);

export function catalogInput(owners: readonly HarnessSettings[], file = modelConfigFile(), own: (owner: HarnessSettings) => unknown = ownSettings, saved: unknown = readJson(file, {})): Record<string, unknown> {
  const models: unknown[] = [];
  const defaults: Record<string, unknown> = {};
  for (const owner of owners) {
    const part = harnessCatalogPart(owner, own(owner));
    models.push(...part.models);
    if (part.default !== undefined) defaults[owner.id] = part.default;
  }
  const aliases = record(saved) ? saved.aliases : undefined;
  return { models, defaults, ...(aliases !== undefined && { aliases }) };
}

export type CatalogEdit = { aliases: string } | { plugin: string; settings: string };

export function editedCatalog(edit: CatalogEdit, owners: readonly HarnessSettings[] = harnessSettings(), file = modelConfigFile()): { text: string; saved: string | null } | { why: string } {
  let saved: string | null;
  try { saved = JSON.stringify(catalogInput(owners, file)); } catch { saved = null; }
  let body: unknown;
  try { body = JSON.parse("aliases" in edit ? edit.aliases : edit.settings); }
  catch (e) { return { why: `The file is not JSON: ${e instanceof Error ? e.message : String(e)}` }; }
  try {
    const input = "aliases" in edit
      ? catalogInput(owners, file, ownSettings, body)
      : catalogInput(owners, file, (owner) => owner.plugin === edit.plugin ? body : ownSettings(owner));
    return { text: JSON.stringify(input), saved };
  } catch (e) {
    return { why: e instanceof Error ? e.message : String(e) };
  }
}

export function harnessOwning(plugin: string, owners: readonly HarnessSettings[] = harnessSettings()): HarnessSettings | undefined {
  return owners.find((owner) => owner.plugin === plugin);
}

export function loadModels(file = modelConfigFile(), owners: () => readonly HarnessSettings[] = harnessSettings): string | null {
  let input: Record<string, unknown>;
  try {
    input = catalogInput(owners(), file);
  } catch (e) {
    if (!catalog()) configureModels(null, harnessProfiles());
    trouble = e instanceof Error ? e.message : String(e);
    return trouble;
  }
  if (!(input.models as unknown[]).length) {
    configureModels(null, harnessProfiles());
    trouble = noModels;
    return trouble;
  }
  try {
    configureModels(input, harnessProfiles());
    trouble = null;
    return null;
  } catch (e) {
    trouble = `Model settings: ${e instanceof Error ? e.message : String(e)}`;
    return trouble;
  }
}

export function reloadModels(file = modelConfigFile()): void {
  const trouble = loadModels(file);
  if (trouble) process.stderr.write(`passe: ${trouble}${catalog() ? " Keeping the models already loaded." : ""}\n`);
}

export function currentPick(choice: unknown, file = modelConfigFile()): ModelPick | null {
  reloadModels(file);
  return modelPick(choice);
}
