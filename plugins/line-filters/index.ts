import { readFileSync } from "node:fs";

const fields = new Map([
  ["group", "group"], ["phase", "workflow.phase"], ["workflow", "workflow.name"],
  ["status", "status"], ["harness", "agent"], ["model", "model"],
]);

export function lineFilters(config: unknown = JSON.parse(readFileSync(new URL("./plugin.json", import.meta.url), "utf8"))) {
  if (!config || typeof config !== "object" || Array.isArray(config)) throw new Error("plugin.json must map filter names to always, foldable or inactive.");
  return Object.entries(config).flatMap(([name, mode]) => {
    const field = fields.get(name);
    if (!field) throw new Error(`Unknown Line filter: ${name}.`);
    if (mode === "inactive") return [];
    if (mode !== "always" && mode !== "foldable") throw new Error(`${name} must be always, foldable or inactive.`);
    return [{ field, label: name[0].toUpperCase() + name.slice(1), foldable: mode === "foldable" }];
  });
}
