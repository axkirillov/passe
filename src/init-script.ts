import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import type { PasseInit } from "./plugin-api.ts";
import { Generation, pinnedFor, requireModule, type Pinned } from "./plugin-modules.ts";

export const starterDefaults: readonly string[] = ["pi", "session-host", "line", "expo", "settings-editor", "composer", "activity-tab"];

export const renamedPlugins: ReadonlyMap<string, string> = new Map([["compose", "composer"]]);

export function starterInit(names: readonly string[] = starterDefaults): string {
  return [
    "export default function (passe) {",
    ...names.map(name => `  passe.use("./plugins/${name}");`),
    "}",
    "",
  ].join("\n");
}

export type PluginFolder = { name: string; dir: string; settings?: unknown };
export type PluginFolders = { folders: PluginFolder[]; problems: string[]; generation?: Generation };
export type SelectedFolders = PluginFolders & { generation: Generation };
export type UsedFolders = PluginFolders & { requested: string[] };

export function initFileBeside(pluginsDir: string): string {
  return join(dirname(pluginsDir), "init.ts");
}

export function managedByInit(dir: string): boolean {
  const record = join(dir, ".passe-plugin.json");
  return existsSync(record) && JSON.parse(readFileSync(record, "utf8")).managedByInit === true;
}

function currentDir(dir: string, pluginsDir: string): string {
  const next = dirname(dir) === pluginsDir ? renamedPlugins.get(basename(dir)) : undefined;
  if (!next) return dir;
  try {
    return existsSync(join(dir, "index.ts")) && !managedByInit(dir) ? dir : join(pluginsDir, next);
  } catch {
    return dir;
  }
}

export function readInit(file: string, generation = pinnedFor(file)?.generation ?? new Generation()): UsedFolders {
  if (!existsSync(file)) return { folders: [], problems: [], requested: [] };
  const folders: PluginFolder[] = [];
  const requested: string[] = [];
  const problems: string[] = [];
  const name = basename(file);
  const fallback = (reason: string): UsedFolders => {
    const requested = starterDefaults.map(part => resolve(dirname(file), "plugins", part));
    const folders = requested.filter(dir => existsSync(join(dir, "index.ts"))).map(dir => ({ name: basename(dir), dir }));
    return { requested, folders, problems: [`${reason} Passe is using the starter defaults.`] };
  };
  const passe: PasseInit = {
    home: resolve(dirname(file)),
    use(folder, settings) {
      if (typeof folder !== "string" || !folder.trim()) {
        problems.push(`${name}: use() needs a folder path.`);
        return;
      }
      const home = folder === "~" || folder.startsWith("~/") ? join(homedir(), folder.slice(1)) : folder;
      const dir = currentDir(isAbsolute(home) ? resolve(home) : resolve(dirname(file), home), resolve(dirname(file), "plugins"));
      const used = basename(dir);
      requested.push(dir);
      if (!existsSync(join(dir, "index.ts"))) problems.push(`${name}: use("${folder}") has no index.ts in ${dir}.`);
      else if (folders.some(one => one.name === used)) problems.push(`${name}: use("${folder}") repeats the name ${used}; passe loads the first.`);
      else folders.push({ name: used, dir, ...(settings !== undefined && { settings }) });
    },
  };
  try {
    const module = requireModule(generation, file);
    if (typeof module.default !== "function") return fallback(`${name} must export a default function that takes passe.`);
    const synchronous = `${name}'s default function must not be async.`;
    if (module.default.constructor.name === "AsyncFunction") return fallback(synchronous);
    const ran: unknown = module.default(passe);
    if (ran instanceof Promise) {
      void ran.catch(() => {});
      return fallback(synchronous);
    }
  } catch (e) {
    return fallback(`${name} did not run: ${e instanceof Error ? e.message : String(e)}`);
  }
  return { folders, problems, requested };
}

export function installedDirs(dir: string): string[] {
  return existsSync(dir) ? readdirSync(dir).sort().filter(name => !name.startsWith(".") && existsSync(join(dir, name, "index.ts"))) : [];
}

const frozen = new WeakMap<Pinned, SelectedFolders>();

export function pluginFolders(dir: string, init = initFileBeside(dir)): SelectedFolders {
  const held = pinnedFor(init);
  if (!held) return selectFolders(dir, init, new Generation(), installedDirs(dir));
  const selected = frozen.get(held) ?? selectFolders(dir, init, held.generation, held.dirs);
  frozen.set(held, selected);
  return { ...selected, folders: [...selected.folders], problems: [...selected.problems] };
}

function selectFolders(dir: string, init: string, generation: Generation, installed: readonly string[]): SelectedFolders {
  const used = readInit(init, generation);
  const folders = [...used.folders];
  const problems = [...used.problems];
  const chosen = new Map(used.folders.map(folder => [folder.name, folder]));
  for (const name of installed) {
    const folder = { name, dir: join(dir, name) };
    const same = chosen.get(name);
    if (!same) {
      try {
        if (managedByInit(folder.dir)) continue;
      } catch {
        problems.push(`Cannot read the install record at ${join(folder.dir, ".passe-plugin.json")}.`);
        continue;
      }
      folders.push(folder);
    }
    else if (resolve(same.dir) !== resolve(folder.dir) && !existsSync(join(folder.dir, ".passe-plugin.json"))) problems.push(`${basename(init)} uses ${same.dir} and ${folder.dir} is also named ${name}; passe loads the one in ${basename(init)}.`);
  }
  return { folders, problems, generation };
}
