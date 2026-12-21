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
  cached = { stamp };
  try {
    const source = selectedSource(pluginFolders(dir).folders);
    cached.source = source;
    return source;
  } catch (error) {
    process.stderr.write(`passe: cannot load requests: ${String(error)}\n`);
    return;
  }
}

export function sourceIn(dir: string): RequestSource | undefined {
  const file = join(dir, "requests.ts");
  if (!existsSync(file)) return;
  const source = createRequire(file)(file).requests as RequestSource;
  if (typeof source?.queue?.list !== "function" || typeof source.queue.read !== "function" || typeof source.queue.title !== "function") {
    throw new Error(file + " must export requests.queue with list, read and title functions.");
  }
  return source;
}

function selectedSource(folders: readonly { dir: string }[]): RequestSource | undefined {
  const sources = folders.filter(folder => existsSync(join(folder.dir, "requests.ts")));
  if (sources.length > 1) throw new Error("Choose one request source. Found " + sources.map(folder => folder.dir).join(", "));
  if (sources.length) return sourceIn(sources[0].dir);
}

export function requestTitle(id: string): string {
  return requestSource()?.queue.title(id) ?? id;
}
