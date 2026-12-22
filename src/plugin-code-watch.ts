import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { ActivityUpdate } from "./activity.ts";
import { fileStamp } from "./plugin-modules.ts";

export const pluginCodeCheckMs = 2_000;
export const pluginsChangedCardId = "plugins-changed";
export const reloadFailedCardId = "plugins-not-reloaded";

const codeFile = /\.[cm]?[jt]s$/;
const testFile = /\.test\.[cm]?[jt]s$/;
const pageFile = /\.(?:html|css)$/;

export type PluginFiles = { code: string[]; pages: string[] };

export function pluginFiles(folders: Iterable<string>, extra: Iterable<string> = []): PluginFiles {
  const code = new Set<string>(extra);
  const pages = new Set<string>();
  const walk = (folder: string, top: boolean) => {
    let entries;
    try { entries = readdirSync(folder, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
      const path = join(folder, entry.name);
      const linked = top && entry.isSymbolicLink() ? statSync(path, { throwIfNoEntry: false }) : undefined;
      if (entry.isDirectory() || linked?.isDirectory()) walk(path, false);
      else if (!entry.isFile() && !linked?.isFile()) continue;
      else if (pageFile.test(entry.name)) pages.add(path);
      else if (codeFile.test(entry.name) && !testFile.test(entry.name)) code.add(path);
    }
  };
  for (const folder of folders) walk(folder, true);
  return { code: [...code].sort(), pages: [...pages].sort() };
}

export function stampOf(files: readonly string[], stampFor = fileStamp): string {
  return files.flatMap(file => {
    const stamp = stampFor(file);
    return stamp ? [`${file} ${stamp}`] : [];
  }).join("\n");
}

export function reloadFailedCard(problems: readonly string[]): ActivityUpdate {
  return {
    id: reloadFailedCardId,
    state: "attention",
    title: "Plugins did not reload",
    detail: [...problems, "Passe keeps using the previous plugin code and tries again after the next change."].join("\n"),
  };
}

export function pluginsChangedCard(): ActivityUpdate {
  return {
    id: pluginsChangedCardId,
    state: "offer",
    title: "Plugins changed — restart passe to finish loading them",
    detail: "A plugin that changed has background work and no onStop hook, so passe keeps its old Activity code running.",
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
