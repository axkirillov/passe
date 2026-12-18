import { join } from "node:path";

import { passConfigFile } from "./passe-config.ts";
import { modelConfigFile } from "./model-config.ts";
import { pricesFile } from "./prices.ts";
import { themesDir, workflowsDir } from "./paths.ts";
import { settingsFileOf } from "./plugin-settings.ts";
import { pluginsDir } from "./plugins.ts";
import { identifier } from "./workflow-pick.ts";

export type Target = { kind: "models" } | { kind: "passe" } | { kind: "prices" } | { kind: "workflow"; name: string } | { kind: "theme"; name: string } | { kind: "plugin"; name: string };
export type Problem = { text: string };

export function keyOf(target: Target): string {
  return "name" in target ? `${target.kind}:${target.name}` : target.kind;
}

export function targetOf(key: unknown): Target | null {
  if (key === "models") return { kind: "models" };
  if (key === "passe") return { kind: "passe" };
  if (key === "prices") return { kind: "prices" };
  if (typeof key !== "string") return null;
  for (const kind of ["workflow", "theme", "plugin"] as const) {
    if (!key.startsWith(`${kind}:`)) continue;
    const name = key.slice(kind.length + 1);
    return identifier.test(name) ? { kind, name } : null;
  }
  return null;
}

export function configFile(target: Target, file?: string): string {
  if (target.kind === "models") return modelConfigFile();
  if (target.kind === "passe") return passConfigFile();
  if (target.kind === "prices") return pricesFile();
  if (target.kind === "theme") return join(themesDir(), `${target.name}.yaml`);
  if (target.kind === "plugin") return settingsFileOf(pluginsDir(), target.name);
  return file ?? join(workflowsDir(), `${target.name}.yaml`);
}

export function langOf(target: Target): "json" | "yaml" {
  return target.kind === "workflow" || target.kind === "theme" ? "yaml" : "json";
}

export function titleOf(target: Target): string {
  if (target.kind === "models") return "Aliases";
  if (target.kind === "passe") return "Passe";
  if (target.kind === "prices") return "Prices";
  if (target.kind === "plugin") return `Plugin ${target.name}`;
  return target.kind === "theme" ? `Theme ${target.name}` : `Workflow ${target.name}`;
}
