import { cardCondition } from "./card-wake.ts";
import { existsSync } from "node:fs";
import { join } from "node:path";

import { cliCommandIn, installedWaitingIn, loadPlugins, pluginsDir, type PluginCli, type Plugins } from "./plugins.ts";
import { initFileBeside, pluginFolders } from "./init-script.ts";
import { waitingOf } from "./waiting-api.ts";
import { bundledWaiting, startWaiting, useWaiting, useWakeConditions, waiting, waitingSettingsFile } from "./waiting.ts";

const noPlugins: Plugins = { plugins: [], problems: [] };

function anyInstalled(dir: string): boolean {
  return existsSync(initFileBeside(dir)) || pluginFolders(dir).folders.length > 0;
}

export function initWaiting(loaded?: Plugins, dir = pluginsDir()): Plugins | Promise<Plugins> {
  if (loaded) {
    const conditions = loaded.plugins.flatMap(p => p.wakeCondition ? [p.wakeCondition] : []);
    if (loaded.plugins.some(p => p.askCard?.wakeOnAnswer)) conditions.unshift(cardCondition);
    useWakeConditions(conditions);
    const plugin = installedWaitingIn(loaded);
    const owner = plugin && loaded.plugins.find(one => one.waiting === plugin);
    const started = plugin && startWaiting(plugin);
    const checked = typeof started === "string" ? started : waitingOf(started, owner?.dir);
    if (typeof checked === "string") {
      useWaiting(undefined);
      const name = owner?.name ?? "waiting";
      process.stderr.write(`passe: plugin ${name}: ${checked} passe uses its own waiting.\n`);
      return { ...loaded, problems: [...loaded.problems, `plugin ${name}: ${checked}`] };
    }
    useWaiting(checked, owner && checked?.page ? join(owner.dir, checked.page) : undefined);
    return loaded;
  }
  if (!anyInstalled(dir)) {
    useWakeConditions([]);
    useWaiting(undefined);
    return noPlugins;
  }
  return loadPlugins(dir).then(plugins => initWaiting(plugins));
}

export function readyWaiting(): Promise<void> {
  return Promise.resolve().then(() => initWaiting()).then(() => undefined, (error: unknown) => {
    process.stderr.write(`passe: the waiting plugin did not load: ${error instanceof Error ? error.message : String(error)}\n`);
  });
}

export function waitingCliIn(loaded: Plugins, name: string): { ok: true; cli: PluginCli } | { ok: false; why: string } {
  if (loaded.plugins.some(plugin => plugin.cli?.some(command => command.name === name))) return cliCommandIn(loaded, name);
  const using = waiting();
  if (using?.cli?.name === name) return { ok: true, cli: using.cli };
  if (!using) return { ok: false, why: `waiting is turned off in ${waitingSettingsFile()}, so there is no "passe ${name}".` };
  return { ok: false, why: `the ${using === bundledWaiting() ? "bundled" : "installed"} waiting plugin does not provide "passe ${name}".` };
}
