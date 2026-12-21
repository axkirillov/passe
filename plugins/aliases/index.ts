import type { NamedPick, PluginNamedPicks } from "passe/plugin-api";

export function aliasesOf(settings: unknown): Readonly<Record<string, NamedPick>> {
  if (settings === undefined) return {};
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) throw new Error("plugin.json must be an object.");
  const { aliases = {} } = settings as Record<string, unknown>;
  if (!aliases || typeof aliases !== "object" || Array.isArray(aliases)) throw new Error("aliases must map names to a model and an effort.");
  return aliases as Record<string, NamedPick>;
}

export const namedPicks: PluginNamedPicks = { picks: aliasesOf };
