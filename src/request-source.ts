import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { initFileBeside, pluginFolders, type SelectedFolders } from "./init-script.ts";
import { pinnedId, requireModule, type Generation } from "./plugin-modules.ts";
import { taskHome } from "./paths.ts";
import type { RequestSource } from "./plugin-api.ts";

let cached: { stamp: string; source?: RequestSource } | undefined;

export function requestSource(): RequestSource | undefined {
  const dir = join(taskHome(), "plugins");
  const stamp = dir + "|" + (pinnedId()?.toString() ?? [dir, initFileBeside(dir)].map(path => path + ":" + statSync(path, { throwIfNoEntry: false })?.mtimeMs).join("|"));
  if (cached?.stamp === stamp) return cached.source;
  cached = { stamp };
  try {
    const source = selectedSource(pluginFolders(dir));
    cached.source = source;
    return source;
  } catch (error) {
    process.stderr.write(`passe: cannot load requests: ${String(error)}\n`);
    return;
  }
}

export function sourceIn(dir: string, generation: Generation): RequestSource | undefined {
  const file = join(dir, "requests.ts");
  if (!existsSync(file)) return;
  const source = requireModule(generation, file).requests as RequestSource;
  if (typeof source?.queue?.list !== "function" || typeof source.queue.read !== "function" || typeof source.queue.title !== "function") {
    throw new Error(file + " must export requests.queue with list, read and title functions.");
  }
  return source;
}

function selectedSource({ folders, generation }: SelectedFolders): RequestSource | undefined {
  const sources = folders.filter(folder => existsSync(join(folder.dir, "requests.ts")));
  if (sources.length > 1) throw new Error("Choose one request source. Found " + sources.map(folder => folder.dir).join(", "));
  if (sources.length) return sourceIn(sources[0].dir, generation);
}

export function requestTitle(id: string): string {
  return requestSource()?.queue.title(id) ?? id;
}
