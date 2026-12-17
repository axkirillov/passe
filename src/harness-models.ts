import { bundledModels } from "../plugins/profiles.ts";

export { bundledModels };

export type HarnessModel = {
  id: string;
  label: string;
  effortFlag: string;
  efforts: string[];
  pattern: string;
  chrome?: boolean;
  explicitDefault?: boolean;
  badge?: readonly (readonly [string, string])[];
  maker?: string;
  requireModel?: boolean;
  aliases?: Record<string, string>;
};

export function validHarnessId(id: unknown): id is string {
  return typeof id === "string" && /^[a-z][a-z0-9-]*$/.test(id) && !["task", "fixer", "constructor"].includes(id);
}

export function profileMap(entries: HarnessModel[]) {
  return new Map(entries.map(entry => [entry.id, entry]));
}

let profiles = profileMap(bundledModels);
export function useProfiles(entries: HarnessModel[]) {
  profiles = profileMap(entries);
}

export function profile(id: string) {
  return profiles.get(id);
}

export function requireProfile(id: string) {
  const found = profile(id);
  if (!found) throw new Error(`Install the ${id} harness plugin to use it.`);
  return found;
}

export function firstHarness() {
  const id = profiles.keys().next().value;
  if (!id) throw new Error("Install a harness plugin to start a session.");
  return id;
}
