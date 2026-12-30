import { randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";

import { pendingPath } from "./archived.ts";
import { atomic } from "./atomic.ts";
import { lockFolder } from "./folder-lock.ts";
import { endsTaskOf, type EndsTask } from "./parked.ts";
import { taskHome } from "./paths.ts";
import type { DoneHistory, PluginActivity, PluginActivityApi } from "./plugin-api.ts";

type Delivery = { archiveKey?: string; ends: EndsTask; doneAt: number; attempted: string[]; recorded?: true };
const directory = () => join(taskHome(), "pending-completions");

function path(id: string) {
  if (!/^[a-zA-Z0-9-]+$/.test(id)) throw new Error("Invalid completion ID.");
  return join(directory(), id + ".json");
}

function save(id: string, event: Delivery) {
  atomic(path(id), JSON.stringify(event), true);
}

export function queueCompletion(ends: EndsTask | undefined, doneAt = Date.now(), archiveKey?: string) {
  if (!ends) return;
  const id = ends.completionId ??= randomUUID();
  if (!existsSync(path(id))) save(id, { ends, doneAt, archiveKey, attempted: [] });
}

export function pendingCompletions(): string[] {
  if (!existsSync(directory())) return [];
  return readdirSync(directory()).filter(name => name.endsWith(".json")).map(name => name.slice(0, -5));
}

export async function deliverCompletion(id: string, history: DoneHistory | undefined, plugins: readonly { name: string; activity: PluginActivity }[], api: PluginActivityApi) {
  const file = path(id);
  if (!existsSync(file)) return;
  const release = lockFolder(directory(), id + ".lock", "Completion delivery");
  try {
    if (!existsSync(file)) return;
    const event: Delivery = JSON.parse(readFileSync(file, "utf8"));
    if (event.archiveKey && existsSync(pendingPath(event.archiveKey))) return;
    const ends = endsTaskOf(event.ends);
    if (!ends || ends.completionId !== id || !Number.isFinite(event.doneAt) || !Array.isArray(event.attempted)) throw new Error("Invalid completion event.");
    const { task, session } = ends;
    const { doneAt } = event;
    const failures: unknown[] = [];
    if (!event.recorded && history) {
      try {
        const recorded = history.list(taskHome()).some(item => item.id === id || (item.task === task && item.doneAt === doneAt));
        if (!recorded) history.record({ completionId: id, session, task, doneAt }, taskHome());
        event.recorded = true;
        save(id, event);
      } catch (error) { failures.push(error); }
    }
    if (task) for (const { name, activity } of plugins) {
      if (!activity.onTaskDone || event.attempted.includes(name)) continue;
      const mark = () => { event.attempted.push(name); save(id, event); };
      if (!activity.retryTaskDone) mark();
      try {
        await activity.onTaskDone({ task, completionId: id }, api);
        if (activity.retryTaskDone) mark();
      } catch (error) {
        if (activity.retryTaskDone) failures.push(error);
        else process.stderr.write("passe: " + name + " completion hook failed: " + String(error) + "\n");
      }
    }
    if (failures.length) throw new AggregateError(failures, failures.map(String).join(", "));
    unlinkSync(file);
  } finally { release(); }
}
