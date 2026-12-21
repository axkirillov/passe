import { existsSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { initFileBeside, pluginFolders } from "./init-script.ts";
import { taskHome } from "./paths.ts";
import type { RequestSource } from "./plugin-api.ts";

let cached: { stamp: string; source?: RequestSource } | undefined;

export function requestSource(): RequestSource | undefined {
  const dir = join(taskHome(), "plugins");
  const stamp = [dir, initFileBeside(dir)].map(path => path + ":" + statSync(path, { throwIfNoEntry: false })?.mtimeMs).join("|");
  if (cached?.stamp === stamp) return cached.source;
  const files = pluginFolders(dir).folders.map(folder => join(folder.dir, "requests.ts")).filter(file => existsSync(file));
  cached = { stamp };
  if (files.length > 1) {
    process.stderr.write(`passe: multiple request sources found. Choose one in init.ts. ${files.join(", ")}\n`);
    return;
  }
  const file = files[0];
  if (!file) return;
  try {
    const source = createRequire(file)(file).requests as RequestSource;
    if (typeof source?.queue?.list !== "function" || typeof source.queue.read !== "function" || typeof source.queue.title !== "function") {
      throw new Error("requests.queue requires list, read and title functions.");
    }
    cached.source = source;
    return source;
  } catch (error) {
    process.stderr.write(`passe: cannot load ${file}: ${String(error)}\n`);
    return;
  }
}

export function requestTitle(id: string): string {
  return requestSource()?.queue.title(id) ?? id;
}
