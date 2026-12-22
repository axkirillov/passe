import type { PluginActivity, PluginActivityApi } from "./plugin-api.ts";
import { activityPluginsIn, codeKeyOf, generationOf, type Plugins } from "./plugins.ts";

export type RunningActivity = { name: string; activity: PluginActivity };
type Running = RunningActivity & { key: string; outdated?: true };

export function activityRunner(api: PluginActivityApi, run: (name: string, hook: () => void) => void, keptOld: () => void = () => {}) {
  let running: Running[] = [];
  let started = false;
  let newest = 0;

  function start({ name, activity }: Running): void {
    if (started && activity.onReady) run(name, () => activity.onReady!(api));
  }

  function replaceable({ name, activity }: Running): boolean {
    if (!started || !activity.onReady) return true;
    if (!activity.onStop) return false;
    run(name, () => activity.onStop!(api));
    return true;
  }

  return {
    hooks: (): readonly RunningActivity[] => running,
    needsRestart: () => running.some(one => one.outdated),
    sync(loaded: Plugins): readonly RunningActivity[] {
      const generation = generationOf(loaded) ?? newest;
      if (generation < newest) return running;
      newest = generation;
      const next: Running[] = activityPluginsIn(loaded).map(({ plugin, activity }) => ({ name: plugin.name, activity, key: codeKeyOf(plugin) }));
      const before = new Map(running.map(one => [one.name, one]));
      const fresh: Running[] = [];
      const keep = (old: Running): Running => ({ ...old, outdated: true });
      const kept = next.map(one => {
        const old = before.get(one.name);
        before.delete(one.name);
        if (old && (old.outdated || old.key === one.key)) return old;
        if (old && !replaceable(old)) return keep(old);
        fresh.push(one);
        return one;
      });
      const wasOutdated = running.some(one => one.outdated);
      const removed = [...before.values()].filter(old => old.outdated || !replaceable(old)).map(keep);
      running = [...kept, ...removed];
      for (const one of fresh) start(one);
      if (!wasOutdated && running.some(one => one.outdated)) keptOld();
      return running;
    },
    ready(): void {
      started = true;
      for (const { name, activity } of running) if (activity.onReady) run(name, () => activity.onReady!(api));
    },
  };
}
