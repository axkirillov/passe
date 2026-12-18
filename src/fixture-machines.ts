import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

function installPluginFixture(task: string, name: string): string {
  const dir = join(task, "plugins", name);
  mkdirSync(dir, { recursive: true });
  cpSync(fileURLToPath(new URL(`../fixtures/passe-plugins/${name}/`, import.meta.url)), dir, { recursive: true });
  writeFileSync(join(dir, "package.json"), '{"type":"module"}\n');
  return join(dir, "plugin.json");
}

export function installMachineFixture(task: string): string {
  installPluginFixture(task, "worktrees");
  return installPluginFixture(task, "machines");
}

export function placesUnder(home: string): { repos: string; worktrees: string } {
  return { repos: join(home, "development", "repos"), worktrees: join(home, "development", "worktrees") };
}

export function installPlacesFixture(task: string, home: string, settings: Record<string, unknown> = {}): string {
  const file = installMachineFixture(task);
  writeFileSync(file, JSON.stringify({ local: placesUnder(home), ...settings }));
  return file;
}

export const machineFolders = { repos: "~/development/repos", worktrees: "~/development/worktrees" };
