import { readdirSync } from "node:fs";

import { opened, stamped } from "./about.ts";
import { doneItems } from "./done.ts";
import { title } from "./log.ts";
import { taskHome, tasksHome } from "./paths.ts";
import { doneHistoryIn, loadPlugins, pricesIn, type Plugins } from "./plugins.ts";
import { pricesFrom, type LoadedPrices } from "./prices.ts";
import { memberships } from "./task-history.ts";
import { taskTokens, type TokenCounter, type UsagePart } from "./token-count.ts";

export type TaskUsage = { id: string; title: string; startedAt: number; doneAt?: number; parts: UsagePart[] };
export type Usage = { tasks: TaskUsage[]; pricesTrouble?: string };

export async function currentPrices(loaded?: Plugins): Promise<LoadedPrices> {
  return pricesFrom(pricesIn(loaded ?? await loadPlugins()));
}

export async function taskUsage(counter: TokenCounter, pause: () => Promise<void>, home = tasksHome()): Promise<Usage> {
  const loaded = await loadPlugins();
  const { prices, trouble } = await currentPrices(loaded);
  const doneAt = new Map<string, number>();
  for (const item of doneItems(doneHistoryIn(loaded), taskHome())) if (item.task) doneAt.set(item.task, Math.max(doneAt.get(item.task) ?? 0, item.doneAt));
  let ids: string[];
  try { ids = readdirSync(home, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name); }
  catch { ids = []; }
  const tasks: TaskUsage[] = [];
  for (const id of ids) {
    await pause();
    const { sessions } = memberships(id);
    if (!sessions.length) continue;
    const { parts } = taskTokens(sessions, prices, counter);
    if (!parts.length) continue;
    const begun = sessions.map(session => session.startedAt).filter(at => at > 0);
    const startedAt = stamped(id) ? opened(id).getTime() : begun.length ? Math.min(...begun) : 0;
    const done = doneAt.get(id);
    tasks.push({ id, title: title(id) ?? id, startedAt, ...(done ? { doneAt: done } : {}), parts });
  }
  counter.save();
  return { tasks, ...(trouble ? { pricesTrouble: trouble } : {}) };
}
