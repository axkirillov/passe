import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { ActivityUpdate } from "./activity.ts";
import { initFileBeside, pluginFolders } from "./init-script.ts";

export const pluginCodeCheckMs = 15_000;
export const pluginsChangedCardId = "plugins-changed";

const codeFile = /\.(?:[cm]?[jt]s)$/;

export function pluginCodeStamp(dir: string): string {
  const stamps: string[] = [];
  const walk = (folder: string) => {
    let entries;
    try { entries = readdirSync(folder, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
      const path = join(folder, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile() && codeFile.test(entry.name)) {
        const stat = statSync(path, { throwIfNoEntry: false });
        if (stat) stamps.push(`${path} ${stat.mtimeMs} ${stat.size}`);
      }
    }
  };
  walk(dir);
  const init = initFileBeside(dir);
  const initStat = statSync(init, { throwIfNoEntry: false });
  if (initStat) stamps.push(`${init} ${initStat.mtimeMs} ${initStat.size}`);
  for (const folder of pluginFolders(dir, init).folders) if (!folder.dir.startsWith(join(dir, "/"))) walk(folder.dir);
  return [...new Set(stamps)].sort().join("\n");
}

export function pluginsChangedCard(): ActivityUpdate {
  return {
    id: pluginsChangedCardId,
    state: "offer",
    title: "Plugins changed — restart passe to use them",
    detail: "Passe keeps running the plugin code it loaded when it started.",
    action: "Restart",
  };
}

export const pluginsChangedNote = "Plugins changed too. Installing restarts passe, which loads them.";

export function withRestart(build: ActivityUpdate): ActivityUpdate {
  return { ...build, detail: [build.detail, pluginsChangedNote].filter(Boolean).join("\n"), action: "Install and restart" };
}

export type UpdateCards = { build?: ActivityUpdate; restart: boolean };
export type UpdateWants = { build?: ActivityUpdate; pluginsChanged: boolean; installing: boolean };

function gone(id: string): ActivityUpdate {
  return { id, state: "offer", title: "", gone: true };
}

export function showUpdateCards(shown: UpdateCards, want: UpdateWants): { shown: UpdateCards; posts: ActivityUpdate[] } {
  const build = want.build && (want.pluginsChanged ? withRestart(want.build) : want.build);
  const restart = want.pluginsChanged && !build && !want.installing;
  const posts: ActivityUpdate[] = [];
  if (shown.build && shown.build.id !== build?.id) posts.push(gone(shown.build.id));
  if (shown.restart && !restart) posts.push(gone(pluginsChangedCardId));
  if (build && JSON.stringify(build) !== JSON.stringify(shown.build)) posts.push(build);
  if (restart && !shown.restart) posts.push(pluginsChangedCard());
  return { shown: { ...(build ? { build } : {}), restart }, posts };
}
