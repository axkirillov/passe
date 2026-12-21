import { createHash } from "node:crypto";
import { copyFileSync, existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import type { PasseInit } from "./plugin-api.ts";

export type PluginFolder = { name: string; dir: string };
export type PluginFolders = { folders: PluginFolder[]; problems: string[] };
export type UsedFolders = PluginFolders & { requested: string[] };

export function initFileBeside(pluginsDir: string): string {
  return join(dirname(pluginsDir), "init.ts");
}

function freshRequire(file: string): Record<string, unknown> {
  const version = createHash("sha1").update(readFileSync(file)).digest("hex").slice(0, 12);
  const copy = join(dirname(file), `.${basename(file, ".ts")}-${process.pid}-${version}.ts`);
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
  const passe: PasseInit = {
    home: resolve(dirname(file)),
    use(folder) {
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
      else folders.push({ name: used, dir });
    },
  };
  try {
    const module = freshRequire(file);
    if (typeof module.default !== "function") problems.push(`${name} must export a default function that takes passe.`);
    else {
      const ran: unknown = module.default(passe);
      if (ran instanceof Promise) problems.push(`${name}'s default function must not be async; passe reads it synchronously.`);
    }
  } catch (e) {
    problems.push(`${name} did not run: ${e instanceof Error ? e.message : String(e)}`);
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
    else if (resolve(same.dir) !== resolve(folder.dir)) problems.push(`${basename(init)} uses ${same.dir} and ${folder.dir} is also named ${name}; passe loads the one in ${basename(init)}.`);
  }
  return { folders, problems };
}
