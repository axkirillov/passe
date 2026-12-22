import { existsSync, mkdirSync, statSync } from "node:fs";
import { join } from "node:path";

import { loadPassConfig } from "./passe-config.ts";
import { pluginsDir } from "./plugins.ts";
import { initFileBeside, pluginFolders } from "./init-script.ts";
import { pinnedId, requireModule } from "./plugin-modules.ts";

import type { MachineProvider, OnMachine, Places, RunOptions } from "./plugin-api.ts";
export type { MachineProvider, OnMachine };

const methods = { onMachine: true, onMac: true, routeFor: true, places: true, localPlaces: true, treeFor: true, cloneOnto: true, gitArgv: true, macLines: true, makeFolder: true, existsThere: true, machineRunning: true, machineOfPidDomain: true, runWords: true, sessionEnv: true, initialPrompt: true } satisfies Record<Exclude<keyof MachineProvider, "launchPrefix">, true>;

export function loadMachineProvider(dir: string): MachineProvider | undefined {
  const { folders, generation } = pluginFolders(dir);
  const entries = folders.filter(folder => existsSync(join(folder.dir, "machine-provider.ts")));
  if (!entries.length) return undefined;
  if (entries.length > 1) throw new Error(`more than one plugin provides machines: ${entries.map(folder => folder.name).sort().join(", ")}.`);
  const file = join(entries[0]!.dir, "machine-provider.ts");
  const { machineProvider } = requireModule(generation, file);
  for (const method of Object.keys(methods)) {
    if (typeof machineProvider?.[method] !== "function") throw new Error(`${file}: machineProvider needs a ${method} function.`);
  }
  return machineProvider;
}

let loaded: { dir: string; version?: string; provider?: MachineProvider } | undefined;
function provider(): MachineProvider | undefined {
  const dir = pluginsDir();
  const version = pinnedId()?.toString() ?? [dir, initFileBeside(dir)].map(path => statSync(path, { throwIfNoEntry: false })?.mtimeMs).join(":");
  if (loaded?.dir !== dir || loaded.version !== version) loaded = { dir, version, provider: loadMachineProvider(dir) };
  return loaded.provider;
}
function required(): MachineProvider {
  const machine = provider();
  if (!machine) throw new Error("no machine provider is installed.");
  return machine;
}

export const onMachine = (path: string) => provider()?.onMachine(path);
export const onMac = (machine: string, path: string) => required().onMac(machine, path);
export const insidePath = (path: string) => onMachine(path)?.inside ?? path;
export const placesOn = (machine: string) => required().places(machine);
export function localPlaces(): Places {
  const machine = provider();
  if (!machine) throw new Error("passe does not know where repositories and worktrees live: install the machines plugin and set local.repos and local.worktrees in its plugin.json.");
  return machine.localPlaces();
}
export const treeFor = (repo: string, machine: string, repos?: string) => required().treeFor(repo, machine, repos);
export const cloneOnto = (from: string, to: string) => required().cloneOnto(from, to);
export const machineExtension = (key: string) => Reflect.get(required(), key);
export const sessionEnv = (machine: string) => required().sessionEnv(machine);
export function launchPrefix(machine: string): string[] {
  const prefix = Reflect.get(required(), "launchPrefix");
  return typeof prefix === "function" ? prefix(machine) : [];
}
export const runWords = (machine: string, argv: readonly string[], options?: RunOptions) => required().runWords(machine, argv, options);
export const machineRunning = (args: string, agent: string) => provider()?.machineRunning(args, agent);
export const runsOnMachine = (args: string, agent: string) => machineRunning(args, agent) !== undefined;
export const machineOfPidDomain = (domain: string | undefined) => provider()?.machineOfPidDomain(domain);
export const namesAHost = (domain: string | undefined) => domain?.includes(":") === true;
export function machineStateEnv(machine: string, env: Record<string, string>) {
  return Object.fromEntries(Object.entries(env).filter(([key, value]) => /^PASSE_(?:[A-Z]+_)?STATE_DIR$/.test(key) && value).map(([key, value]) => [key, join(value, `machine-${machine}`)]));
}

export const machineStateDirectory = (machine: string, base: string) => join(base, `machine-${machine}`);
export const existsThere = (path: string) => provider()?.existsThere(path);
export const macLines = (dir: string, output: string) => provider()?.macLines(dir, output) ?? output;

export function routeFor(repo: string): string | undefined {
  loadPassConfig();
  return provider()?.routeFor(repo);
}

export function initialTaskPrompt(cwd: string, message: string): string {
  loadPassConfig();
  const at = onMachine(cwd);
  const prompt = at && required().initialPrompt(at.machine);
  return prompt ? `${message}\n\n${prompt}` : message;
}

export function gitArgv(dir: string, args: string[], git = "git", env?: Record<string, string>): [string, string[]] {
  return provider()?.gitArgv(dir, args, git, env) ?? [git, ["-C", dir, ...args]];
}

export function makeFolder(path: string): void {
  const machine = provider();
  if (machine) machine.makeFolder(path);
  else mkdirSync(path, { recursive: true });
}
