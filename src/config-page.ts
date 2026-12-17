import { join } from "node:path";

import { passConfigFile } from "./passe-config.ts";
import { modelConfigFile } from "./model-config.ts";
import { pricesFile } from "./prices.ts";
import { themesDir, workflowsDir } from "./paths.ts";
import { identifier } from "./workflow-pick.ts";

export type Target = { kind: "models" } | { kind: "passe" } | { kind: "prices" } | { kind: "workflow"; name: string } | { kind: "theme"; name: string };
export type Problem = { text: string };

export function keyOf(target: Target): string {
  return target.kind === "workflow" || target.kind === "theme" ? `${target.kind}:${target.name}` : target.kind;
}

export function targetOf(key: unknown): Target | null {
  if (key === "models") return { kind: "models" };
  if (key === "passe") return { kind: "passe" };
  if (key === "prices") return { kind: "prices" };
  if (typeof key !== "string") return null;
  for (const kind of ["workflow", "theme"] as const) {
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
  return file ?? join(workflowsDir(), `${target.name}.yaml`);
}

export function langOf(target: Target): "json" | "yaml" {
  return target.kind === "workflow" || target.kind === "theme" ? "yaml" : "json";
}

export function titleOf(target: Target): string {
  if (target.kind === "models") return "Models";
  if (target.kind === "passe") return "Passe";
  if (target.kind === "prices") return "Prices";
  return target.kind === "theme" ? `Theme ${target.name}` : `Workflow ${target.name}`;
}
