import { readFileSync } from "node:fs";
import { join } from "node:path";

import { harnessProfiles } from "./harness-plugins.ts";
import { tilde } from "./about.ts";
import { catalog, configureModels, modelPick, type ModelPick } from "./models.ts";
import { taskHome } from "./paths.ts";

export function modelConfigFile(): string {
  return join(taskHome(), "models.json");
}

let trouble: string | null = null;

export function modelsTrouble(): string | null {
  return catalog() ? null : trouble;
}

export function loadModels(file = modelConfigFile()): string | null {
  const shown = tilde(file);
  let text: string;
  try { text = readFileSync(file, "utf8"); }
  catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") configureModels(null, harnessProfiles());
    trouble = (e as NodeJS.ErrnoException).code === "ENOENT" ? `There is no ${shown}.` : `${shown} could not be read: ${e instanceof Error ? e.message : String(e)}`;
    return trouble;
  }
  try {
    configureModels(JSON.parse(text), harnessProfiles());
    trouble = null;
    return null;
  } catch (e) {
    if (!catalog() && e instanceof SyntaxError) configureModels(null, harnessProfiles());
    trouble = `${shown}: ${e instanceof Error ? e.message : String(e)}`;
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
