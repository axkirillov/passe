import { existsSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

import { onMachine } from "./machine.ts";
import { pluginsDir } from "./plugins.ts";

export type WorktreeReady = { worktree: string; main: string; machine?: string; how: "created" | "restored" | "rebuilt" };
type WorktreeHook = { plugin: string; worktreeReady(event: WorktreeReady): void };

const hookFile = "worktree-hook.ts";

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function worktreeHooks(dir = pluginsDir(), warn = console.error): WorktreeHook[] {
  if (!existsSync(dir)) return [];
  const hooks: WorktreeHook[] = [];
  for (const plugin of readdirSync(dir).sort()) {
    const file = join(dir, plugin, hookFile);
    if (plugin.startsWith(".") || !existsSync(join(dir, plugin, "index.ts")) || !existsSync(file)) continue;
    try {
      const { worktreeReady } = createRequire(file)(file);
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
