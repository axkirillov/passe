import { existsSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { multiplexerPlugin as tmux } from "../plugins/tmux/multiplexer.ts";
import { multiplexerPlugin as zellij } from "../plugins/zellij/multiplexer.ts";
import { multiplexerPlugin as sessionHost } from "../plugins/session-host/multiplexer.ts";
import type { Adapter, AdapterContext, MultiplexerPlugin, PaneAdapter } from "./plugin-api.ts";
import { quote } from "./agent-launch.ts";
import { launchPrefix, machineStateEnv, onMachine, runWords, sessionEnv } from "./machine.ts";
import { forgetPanes } from "./panes.ts";
import { searchPath, taskHome } from "./paths.ts";
import { pluginsDir } from "./plugins.ts";
import { initFileBeside, pluginFolders } from "./init-script.ts";
import { unsettingSessionMarkers, withoutSessionMarkers } from "./session-markers.ts";

const bundled: readonly MultiplexerPlugin[] = [tmux, zellij, sessionHost];

function context(): AdapterContext {
  return { quote, launchPrefix, machineStateEnv, onMachine, runWords, sessionEnv, forgetPanes, searchPath, taskHome, unsettingSessionMarkers, withoutSessionMarkers };
}

export function loadMultiplexers(dir: string, defaults = bundled): Map<string, Adapter> {
  const plugins = new Map(defaults.map(p => [p.id, p]));
  const owners = new Map<string, string>();
  for (const { name, dir: folder } of pluginFolders(dir).folders) {
    const file = join(folder, "multiplexer.ts");
    if (!existsSync(file)) continue;
    const plugin: MultiplexerPlugin = createRequire(file)(file).multiplexerPlugin;
    if (plugin?.version !== 1 || typeof plugin.create !== "function" || typeof plugin.id !== "string" || !/^[a-z][a-z0-9-]*$/.test(plugin.id)) throw new Error(`${file}: expected a version 1 multiplexer plugin.`);
    if (owners.has(plugin.id)) throw new Error(`Both ${owners.get(plugin.id)} and ${name} provide the ${plugin.id} multiplexer.`);
    owners.set(plugin.id, name);
    plugins.set(plugin.id, plugin);
  }
  return new Map([...plugins].map(([id, plugin]) => {
    const adapter = plugin.create(context());
    const methods = adapter?.kind === "run" ? ["allocate", "inspect", "launch", "stop", "attach"] : ["panes", "session", "focus", "stop", "respawn", "read", "readAsync", "paste"];
    if (!["pane", "run"].includes(adapter?.kind) || !methods.every(k => typeof Reflect.get(adapter, k) === "function") || (adapter.kind === "pane" && typeof adapter.guest !== "boolean")) throw new Error(`Incomplete ${id} multiplexer adapter.`);
    return [id, adapter];
  }));
}

let cache: { dir: string; version?: string; entries: Map<string, Adapter> } | undefined;
export function adapters(): Map<string, Adapter> {
  const dir = pluginsDir();
  const version = [dir, initFileBeside(dir)].map(path => statSync(path, { throwIfNoEntry: false })?.mtimeMs).join(":");
  if (!cache || dir !== cache.dir || version !== cache.version) cache = { dir, version, entries: loadMultiplexers(dir) };
  return cache.entries;
}

export function adapterFor(id: string): Adapter {
  const adapter = adapters().get(id);
  if (!adapter) throw new Error(`Install the ${id} multiplexer plugin to use this backend. No other terminal was selected.`);
  return adapter;
}

export function paneAdapters(): [string, PaneAdapter][] {
  return [...adapters()].filter((entry): entry is [string, PaneAdapter] => entry[1].kind === "pane");
}

export function addressBackend(address: string): string {
  const slash = address.indexOf("/");
  return slash < 0 ? "tmux" : address.slice(0, slash);
}
