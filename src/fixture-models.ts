import "./fixture-profiles.ts";
import { fileURLToPath } from "node:url";
import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const exampleCatalog = {
  models: [
    { id: "opus", label: "Opus 5.5", agent: "claude", spec: "claude-opus-5-5", efforts: ["medium", "high", "xhigh"] },
    { id: "fable", label: "Fable 5.2", agent: "claude", spec: "claude-fable-5-2", efforts: ["medium", "high", "xhigh"] },
    { id: "astra", label: "Astra", agent: "pi", spec: "openai-codex/gpt-6.2-astra", efforts: ["medium", "high", "xhigh"] },
    { id: "sol", label: "6.2 Sol", agent: "pi", spec: "openai-codex/gpt-6.2-sol", efforts: ["medium", "high", "xhigh"] },
  ],
  defaults: { claude: "opus", pi: "sol" } as Record<string, string>,
};

export function harnessSettingsFile(taskHome: string, agent: string): string {
  return join(taskHome, "plugins", agent, "plugin.json");
}

export function installHarnessFixtures(taskHome: string): void {
  for (const agent of ["claude", "pi"]) {
    const source = fileURLToPath(new URL(`../plugins/${agent}/`, import.meta.url));
    const dest = join(taskHome, "plugins", agent);
    cpSync(source, dest, { recursive: true, force: false });
    writeFileSync(join(dest, "package.json"), '{"type":"module"}\n');
  }
}

export function seedModels(taskHome: string, catalog = exampleCatalog): void {
  installHarnessFixtures(taskHome);
  for (const agent of ["claude", "pi"]) {
    const file = harnessSettingsFile(taskHome, agent);
    mkdirSync(join(file, ".."), { recursive: true });
    const models = catalog.models.filter((model) => model.agent === agent).map(({ agent: _, ...model }) => model);
    writeFileSync(file, JSON.stringify({ models, ...(catalog.defaults[agent] && { default: catalog.defaults[agent] }) }, null, 2) + "\n");
  }
}
