import { createHash } from "node:crypto";
import { copyFileSync, existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { threadId } from "node:worker_threads";
import type { PasseInit } from "./plugin-api.ts";

export const starterDefaults: readonly string[] = ["pi", "session-host", "line", "expo", "settings-editor", "compose"];

export function starterInit(names: readonly string[] = starterDefaults): string {
  return [
    "export default function (passe) {",
    ...names.map(name => `  passe.use("./plugins/${name}");`),
    "}",
    "",
  ].join("\n");
}

export type PluginFolder = { name: string; dir: string; settings?: unknown };
export type PluginFolders = { folders: PluginFolder[]; problems: string[] };
export type UsedFolders = PluginFolders & { requested: string[] };

export function initFileBeside(pluginsDir: string): string {
  return join(dirname(pluginsDir), "init.ts");
}

function freshRequire(file: string): Record<string, unknown> {
  const version = createHash("sha1").update(readFileSync(file)).digest("hex").slice(0, 12);
  const copy = join(dirname(file), `.${basename(file, ".ts")}-${process.pid}-${threadId}-${version}.ts`);
  copyFileSync(file, copy);
  try {
    return createRequire(copy)(copy);
  } finally {
    rmSync(copy, { force: true });
  }
}

export function readInit(file: string): UsedFolders {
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
      const dir = isAbsolute(home) ? resolve(home) : resolve(dirname(file), home);
      const used = basename(dir);
      requested.push(dir);
      if (!existsSync(join(dir, "index.ts"))) problems.push(`${name}: use("${folder}") has no index.ts in ${dir}.`);
      else if (folders.some(one => one.name === used)) problems.push(`${name}: use("${folder}") repeats the name ${used}; passe loads the first.`);
      else folders.push({ name: used, dir, ...(settings !== undefined && { settings }) });
    },
  };
  try {
    const module = freshRequire(file);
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

export function pluginFolders(dir: string, init = initFileBeside(dir)): PluginFolders {
  const used = readInit(init);
  const folders = [...used.folders];
  const problems = [...used.problems];
  const chosen = new Map(used.folders.map(folder => [folder.name, folder]));
  const installed = existsSync(dir) ? readdirSync(dir).sort().filter(name => !name.startsWith(".") && existsSync(join(dir, name, "index.ts"))) : [];
  for (const name of installed) {
    const folder = { name, dir: join(dir, name) };
    const same = chosen.get(name);
    if (!same) {
      const record = join(folder.dir, ".passe-plugin.json");
      if (existsSync(record)) {
        try {
          if (JSON.parse(readFileSync(record, "utf8")).managedByInit === true) continue;
        } catch {
          problems.push(`Cannot read the install record at ${record}.`);
          continue;
        }
      }
      folders.push(folder);
    }
    else if (resolve(same.dir) !== resolve(folder.dir) && !existsSync(join(folder.dir, ".passe-plugin.json"))) problems.push(`${basename(init)} uses ${same.dir} and ${folder.dir} is also named ${name}; passe loads the one in ${basename(init)}.`);
  }
  return { folders, problems };
}
