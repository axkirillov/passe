import { closeSync, existsSync, openSync, readSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, join } from "node:path";
import { harnessHost } from "./harness-host.ts";
import { machineRunning } from "./machine.ts";
import { agentDir, taskHome } from "./paths.ts";
import { pluginsDir } from "./plugins.ts";
import { initFileBeside, pluginFolders } from "./init-script.ts";
import { settingsFileOf } from "./plugin-settings.ts";
import { bundledHarnesses, bundledHarnessSettings } from "../plugins/harnesses.ts";
import { loadPassConfig, passConfigFile } from "./passe-config.ts";
import { bundledModels, validHarnessId } from "./harness-models.ts";
import type { HarnessPlugin, Launch } from "./plugin-api.ts";

const installedIn = new WeakMap<HarnessPlugin, string>();

export function loadHarnesses(dir: string, bundled: HarnessPlugin[] = bundledHarnesses(), enabled?: string[]) {
  const found = new Map(bundled.map(plugin => [plugin.model.id, plugin]));
  for (const plugin of bundled) plugin.bind?.(harnessHost());
  const external = new Set<string>();
  if (enabled?.length === 0) return new Map<string, HarnessPlugin>();
  for (const { dir: folder } of pluginFolders(dir).folders) {
    const file = join(folder, "harness.ts");
    if (!existsSync(file)) continue;
    const plugin: HarnessPlugin = createRequire(file)(file).harnessPlugin;
    const model = plugin?.model;
    if (enabled && validHarnessId(model?.id) && !enabled.includes(model.id)) continue;
    if (plugin?.version !== 1 || !validHarnessId(model?.id) || !model.label || !Array.isArray(model.efforts) || !model.efforts.length ||
        typeof model.pattern !== "string" || !/^--[a-z][a-z-]*$/.test(model.effortFlag) || !["id", "transcript"].includes(plugin.resumeBy) ||
        typeof plugin.launch !== "function" || typeof plugin.matches !== "function") throw new Error(`${file}: expected a version 1 harness plugin.`);
    new RegExp(model.pattern);
    if (external.has(model.id)) throw new Error(`More than one plugin provides the ${model.id} harness.`);
    external.add(model.id);
    plugin.bind?.(harnessHost());
    installedIn.set(plugin, folder);
    found.set(model.id, plugin);
  }
  if (enabled) for (const id of found.keys()) if (!enabled.includes(id)) found.delete(id);
  for (const plugin of found.values()) {
    for (const alias of plugin.legacyOwners ?? []) {
      if (found.has(alias) || [...found.values()].some(p => p !== plugin && p.legacyOwners?.includes(alias))) throw new Error(`Ambiguous transcript owner: ${alias}.`);
    }
  }
  return found;
}

let cache: { dir: string; version: string; entries: Map<string, HarnessPlugin> } | undefined;
export function harnesses() {
  const dir = pluginsDir();
  const version = [dir, passConfigFile(), initFileBeside(dir)].map(path => statSync(path, { throwIfNoEntry: false })?.mtimeMs).join(":");
  if (!cache || dir !== cache.dir || version !== cache.version) {
    let enabled: string[] | undefined;
    try { enabled = loadPassConfig().harnesses; } catch { enabled = cache?.dir === dir ? [...cache.entries.keys()] : undefined; }
    cache = { dir, version, entries: loadHarnesses(dir, bundledHarnesses(), enabled) };
  }
  return cache.entries;
}

export function harnessProfiles() {
  const profiles = [...harnesses().values()].map(p => p.model);
  return profiles.length === bundledModels.length && profiles.every((p, i) => p === bundledModels[i]) ? bundledModels : profiles;
}

export type HarnessSettings = { id: string; plugin: string; file: string; defaults: unknown };

export function harnessSettingsOf(plugin: HarnessPlugin, dir = pluginsDir()): HarnessSettings {
  const own = installedIn.get(plugin);
  const id = plugin.model.id;
  if (own) return { id, plugin: basename(own), file: join(own, "plugin.json"), defaults: {} };
  return { id, plugin: id, file: settingsFileOf(dir, id), defaults: bundledHarnessSettings[id] ?? {} };
}

export function harnessSettings(): HarnessSettings[] {
  return [...harnesses().values()].map(plugin => harnessSettingsOf(plugin));
}

export function harnessFor(id: string) {
  const plugin = harnesses().get(id);
  if (!plugin) throw new Error(`Install the ${id} harness plugin to use it.`);
  return plugin;
}

export function legacyAgent(value: unknown) {
  if (validHarnessId(value)) return value;
  return [...harnesses().values()].find(p => p.legacyDefault)?.model.id ?? "unknown";
}

export function byFile(id: string) {
  const entries = harnesses();
  const plugin = entries.get(id);
  return plugin ? plugin.resumeBy === "transcript" : [...entries.values()].some(p => p.legacyAgent === id && p.resumeBy === "transcript");
}

export function journalDir(plugin: HarnessPlugin) {
  return plugin.sessionsDir?.() ?? join(taskHome(), "harnesses", plugin.model.id, "sessions");
}

export function stateDir(plugin: HarnessPlugin) {
  return plugin.stateDir?.() ?? join(taskHome(), "harnesses", plugin.model.id, "state");
}

function ownerOf(file: string): string | undefined {
  const fd = openSync(file, "r");
  try {
    const bytes = Buffer.alloc(4096);
    const size = readSync(fd, bytes, 0, bytes.length, 0);
    const first = bytes.toString("utf8", 0, size).split("\n", 1)[0];
    if (!first?.includes('"passeProvider"')) return;
    const header = JSON.parse(first);
    if (header.type !== "session" || typeof header.passeProvider !== "string") throw new Error("Invalid provider session header.");
    return header.passeProvider;
  } finally { closeSync(fd); }
}

export function savedHarness(agent: string, file?: string) {
  if (!file || !existsSync(file)) return agent;
  const owner = ownerOf(file);
  if (!owner) return agent;
  const plugin = harnesses().get(owner) ?? [...harnesses().values()].find(p => p.legacyOwners?.includes(owner));
  if (!plugin) throw new Error(`Install the ${owner} plugin to resume this conversation.`);
  if (plugin.model.id !== agent && !(plugin.legacyAgent === agent && plugin.legacyOwners?.includes(owner))) {
    throw new Error("The transcript belongs to a different harness.");
  }
  return plugin.model.id;
}

export function resumeFlags(agent: string, flags: readonly string[] = []) {
  const { model, legacyEffortFlag } = harnessFor(agent);
  return flags.map(flag => legacyEffortFlag && (flag === legacyEffortFlag || flag.startsWith(legacyEffortFlag + "="))
    ? model.effortFlag + flag.slice(legacyEffortFlag.length) : flag);
}

export function guestHarness(args: string, plugin: HarnessPlugin) {
  const command = plugin.machineCommand ?? plugin.model.id;
  const machine = machineRunning(args, command);
  if (!machine || !plugin.machineCommand) return machine;
  const words = args.split(/\s+/);
  const at = words.findIndex(word => word === command || word.endsWith("/" + command));
  return at >= 0 && plugin.matches(words.slice(at).join(" ")) ? machine : undefined;
}

export function launchHarness(agent: string, request: Omit<Launch, "taskHome" | "sessionsDir" | "stateDir" | "dirs"> & { dirs?: Launch["dirs"] }) {
  const plugin = harnessFor(agent);
  const spec = plugin.launch({
    ...request, taskHome: taskHome(), sessionsDir: journalDir(plugin), stateDir: stateDir(plugin),
    dirs: request.dirs ?? { agent: agentDir(), relay: "" },
  });
  if (!spec.argv?.length || !spec.argv.every(arg => typeof arg === "string") || !spec.env) throw new Error(`Invalid launch from ${agent}.`);
  return spec;
}
