import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { Ajv, type ErrorObject, type ValidateFunction } from "ajv";

import claudeDefaults from "../plugins/claude/plugin.json" with { type: "json" };
import claudeSchema from "../plugins/claude/settings.schema.json" with { type: "json" };
import composeDefaults from "../plugins/compose/plugin.json" with { type: "json" };
import composeSchema from "../plugins/compose/settings.schema.json" with { type: "json" };
import doneCardDefaults from "../plugins/done-card/plugin.json" with { type: "json" };
import doneCardSchema from "../plugins/done-card/settings.schema.json" with { type: "json" };
import expoSchema from "../plugins/expo/settings.schema.json" with { type: "json" };
import lineDefaults from "../plugins/line/plugin.json" with { type: "json" };
import lineSchema from "../plugins/line/settings.schema.json" with { type: "json" };
import piDefaults from "../plugins/pi/plugin.json" with { type: "json" };
import piSchema from "../plugins/pi/settings.schema.json" with { type: "json" };
import rowActionsDefaults from "../plugins/row-actions/plugin.json" with { type: "json" };
import rowActionsSchema from "../plugins/row-actions/settings.schema.json" with { type: "json" };
import waitingDefaults from "../plugins/waiting/plugin.json" with { type: "json" };
import waitingSchema from "../plugins/waiting/settings.schema.json" with { type: "json" };

import type { SettingsCheck } from "./plugin-api.ts";
export type { SettingsCheck };
export type SettingsOwner = {
  name: string;
  schema: object;
  defaults: unknown;
  check?: SettingsCheck;
};
export type EditablePlugin = SettingsOwner & { file: string; installed: boolean };

export const schemaFileName = "settings.schema.json";

export const bundledSettings: readonly SettingsOwner[] = [
  { name: "claude", schema: claudeSchema, defaults: claudeDefaults },
  { name: "compose", schema: composeSchema, defaults: composeDefaults },
  { name: "done-card", schema: doneCardSchema, defaults: doneCardDefaults },
  { name: "expo", schema: expoSchema, defaults: {} },
  { name: "line", schema: lineSchema, defaults: lineDefaults },
  { name: "pi", schema: piSchema, defaults: piDefaults },
  { name: "row-actions", schema: rowActionsSchema, defaults: rowActionsDefaults },
  { name: "waiting", schema: waitingSchema, defaults: waitingDefaults },
];

const ajv = new Ajv({ allErrors: true, strict: false });
const compiled = new WeakMap<object, ValidateFunction>();

function validatorOf(schema: object): ValidateFunction {
  let validate = compiled.get(schema);
  if (!validate) {
    validate = ajv.compile(schema);
    compiled.set(schema, validate);
  }
  return validate;
}

function said(error: ErrorObject): string {
  const where = error.instancePath.slice(1).split("/").filter(Boolean).join(".");
  if (error.propertyName !== undefined) {
    const allowed = error.keyword === "enum" ? ` Use one of ${(error.params as { allowedValues: unknown[] }).allowedValues.join(", ")}.` : "";
    return `${where || "The settings"} has an unknown name ${JSON.stringify(error.propertyName)}.${allowed}`;
  }
  const extra = error.keyword === "additionalProperties" ? ` (${(error.params as { additionalProperty: string }).additionalProperty})`
    : error.keyword === "enum" ? `: ${(error.params as { allowedValues: unknown[] }).allowedValues.map(v => JSON.stringify(v)).join(", ")}`
    : "";
  return `${where || "The settings"} ${error.message ?? "are not valid"}${extra}.`;
}

export function schemaProblem(schema: unknown): string | undefined {
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) return `${schemaFileName} must hold a JSON Schema object.`;
  try {
    validatorOf(schema);
    return undefined;
  } catch (e) {
    return `${schemaFileName} is not a valid JSON Schema: ${e instanceof Error ? e.message : String(e)}`;
  }
}

export function schemaProblems(schema: object, value: unknown): string[] {
  const validate = validatorOf(schema);
  if (validate(value)) return [];
  return [...new Set((validate.errors ?? []).filter(error => error.keyword !== "propertyNames").map(said))];
}

export function readSchema(dir: string): object | string | undefined {
  const file = join(dir, schemaFileName);
  if (!existsSync(file)) return undefined;
  let schema: unknown;
  try {
    schema = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    return `${schemaFileName} is not JSON: ${e instanceof Error ? e.message : String(e)}`;
  }
  return schemaProblem(schema) ?? (schema as object);
}

export function folderSettingsProblems(dir: string): string[] {
  const schema = readSchema(dir);
  if (schema === undefined) return [];
  if (typeof schema === "string") return [schema];
  const file = join(dir, "plugin.json");
  if (!existsSync(file)) return [];
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    return [`plugin.json is not JSON: ${e instanceof Error ? e.message : String(e)}`];
  }
  return schemaProblems(schema, value);
}

export async function settingsProblems(text: string, owner: Pick<SettingsOwner, "schema" | "check">): Promise<string[]> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (e) {
    return [`The file is not JSON: ${e instanceof Error ? e.message : String(e)}`];
  }
  const shaped = schemaProblems(owner.schema, value);
  if (shaped.length || !owner.check) return shaped;
  try {
    return [...await owner.check(value)];
  } catch (e) {
    return [`The plugin's settings check failed: ${e instanceof Error ? e.message : String(e)}`];
  }
}

export function settingsFileOf(pluginsDir: string, name: string): string {
  return join(pluginsDir, name, "plugin.json");
}

export function replaces(pluginsDir: string, name: string): boolean {
  return existsSync(join(pluginsDir, name, "index.ts"));
}

export function userSettings(pluginsDir: string, name: string): unknown {
  if (replaces(pluginsDir, name)) return undefined;
  const file = settingsFileOf(pluginsDir, name);
  if (!existsSync(file)) return undefined;
  return JSON.parse(readFileSync(file, "utf8"));
}

export function editablePlugins(
  pluginsDir: string,
  installed: readonly (SettingsOwner & { dir: string })[],
  bundled: readonly SettingsOwner[] = bundledSettings,
): EditablePlugin[] {
  const found: EditablePlugin[] = installed.map(owner => ({ ...owner, file: join(owner.dir, "plugin.json"), installed: true }));
  for (const owner of bundled) {
    if (replaces(pluginsDir, owner.name)) continue;
    found.push({ ...owner, file: settingsFileOf(pluginsDir, owner.name), installed: false });
  }
  return found.sort((a, b) => a.name.localeCompare(b.name));
}

export function settingsText(plugin: Pick<EditablePlugin, "file" | "defaults">): string {
  try {
    return readFileSync(plugin.file, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    return JSON.stringify(plugin.defaults ?? {}, null, 2) + "\n";
  }
}
