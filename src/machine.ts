import { existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

import { loadPassConfig } from "./passe-config.ts";
import { pluginsDir } from "./plugins.ts";

export type OnMachine = { machine: string; inside: string };
type Places = { root: string; repos: string };
type RunOptions = { cwd?: string; env?: Record<string, string> };
export type MachineProvider = {
  onMachine(path: string): OnMachine | undefined;
  onMac(machine: string, inside: string): string;
  routeFor(repo: string): string | undefined;
  places(machine: string): Places;
  localPlaces(): Places;
  treeFor(repo: string, machine: string, repos?: string): { clone: string; root: string };
  cloneOnto(source: string, clone: string): void;
  gitArgv(dir: string, args: string[], git?: string, env?: Record<string, string>): [string, string[]];
  macLines(dir: string, output: string): string;
  makeFolder(path: string): void;
  existsThere(path: string): boolean | undefined;
  machineRunning(args: string, agent: string): string | undefined;
  machineOfPidDomain(domain: string | undefined): string | undefined;
  runWords(machine: string, argv: readonly string[], options?: RunOptions): string[];
  sessionEnv(machine: string): Record<string, string>;
  initialPrompt(machine: string): string | undefined;
};

const methods = { onMachine: true, onMac: true, routeFor: true, places: true, localPlaces: true, treeFor: true, cloneOnto: true, gitArgv: true, macLines: true, makeFolder: true, existsThere: true, machineRunning: true, machineOfPidDomain: true, runWords: true, sessionEnv: true, initialPrompt: true } satisfies Record<keyof MachineProvider, true>;

export function loadMachineProvider(dir: string): MachineProvider | undefined {
  if (!existsSync(dir)) return undefined;
  const entries = readdirSync(dir).filter(name => !name.startsWith(".") && existsSync(join(dir, name, "index.ts")) && existsSync(join(dir, name, "machine-provider.ts")));
  if (!entries.length) return undefined;
  if (entries.length > 1) throw new Error(`more than one plugin provides machines: ${entries.sort().join(", ")}.`);
  const file = join(dir, entries[0]!, "machine-provider.ts");
  const { machineProvider } = createRequire(file)(file);
  for (const method of Object.keys(methods)) {
    if (typeof machineProvider?.[method] !== "function") throw new Error(`${file}: machineProvider needs a ${method} function.`);
  }
  return machineProvider;
}

let loaded: { dir: string; version?: number; provider?: MachineProvider } | undefined;
function provider(): MachineProvider | undefined {
  const dir = pluginsDir();
  const version = statSync(dir, { throwIfNoEntry: false })?.mtimeMs;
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
