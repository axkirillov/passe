import { readFileSync } from "node:fs";
import type { LaunchAddition } from "passe/plugin-api";

export type Capability = { label: string; harness: string; says?: string; with?: LaunchAddition; without?: LaunchAddition };
export type Capabilities = ReadonlyMap<string, Capability>;

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

export function capabilitiesOf(settings: unknown): Capabilities {
  if (settings === undefined) return new Map();
  if (!isObject(settings)) throw new Error("the capabilities settings must be an object.");
  const { capabilities = {} } = settings;
  if (!isObject(capabilities)) throw new Error("capabilities must map names to a label and a harness.");
  return new Map(Object.entries(capabilities).map(([name, value]) => {
    if (!isObject(value) || typeof value.label !== "string" || !value.label.trim() || typeof value.harness !== "string" || !value.harness) {
      throw new Error(`the capability ${name} needs a label and a harness.`);
    }
    return [name, value as Capability];
  }));
}

export function settingsFrom(file: URL = new URL("./plugin.json", import.meta.url)): unknown {
  try { return JSON.parse(readFileSync(file, "utf8")); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}
