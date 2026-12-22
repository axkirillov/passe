import { existsSync } from "node:fs";
import { join } from "node:path";

import { onMachine } from "./machine.ts";
import { pluginsDir } from "./plugins.ts";
import { pluginFolders } from "./init-script.ts";
import { requireModule } from "./plugin-modules.ts";
import type { WorktreeReady } from "./plugin-api.ts";
export type { WorktreeReady };

type WorktreeHook = { plugin: string; worktreeReady(event: WorktreeReady): void };

const hookFile = "worktree-hook.ts";

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function worktreeHooks(dir = pluginsDir(), warn = console.error): WorktreeHook[] {
  const hooks: WorktreeHook[] = [];
  const { folders, generation } = pluginFolders(dir);
  for (const { name: plugin, dir: folder } of folders) {
    const file = join(folder, hookFile);
    if (!existsSync(file)) continue;
    try {
      const { worktreeReady } = requireModule(generation, file);
      if (typeof worktreeReady !== "function") throw new Error(`${hookFile} needs a worktreeReady function.`);
      hooks.push({ plugin, worktreeReady });
    } catch (e) {
      warn(`passe: plugin ${plugin}: ${message(e)}`);
    }
  }
  return hooks;
}

export function announceWorktree(event: Omit<WorktreeReady, "machine">, dir = pluginsDir(), warn = console.error): void {
  let machine: string | undefined;
  try { machine = onMachine(event.worktree)?.machine; }
  catch (e) { warn(`passe: ${event.worktree}: ${message(e)}`); return; }
  const ready: WorktreeReady = { ...event, ...(machine && { machine }) };
  for (const hook of worktreeHooks(dir, warn)) {
    try { hook.worktreeReady({ ...ready }); }
    catch (e) { warn(`passe: plugin ${hook.plugin}: ${message(e)}`); }
  }
}
