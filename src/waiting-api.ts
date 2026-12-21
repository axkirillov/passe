import { realpathSync, statSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";

import type { PluginWaiting, WaitAsk, WaitGroup } from "./plugin-api.ts";

export type { PendingStart, PluginWaiting, SendLater, WaitAsk, WaitCheck, WaitGroup, WaitingApi, WaitingPlugin, WaitingSession, WaitStop, WaitTarget, WakeDetail } from "./plugin-api.ts";
export type StopAsk = { how: "park" } | WaitAsk;

export const coreLineGroups = ["relay", "working", "parked", "promptUp", "idle", "expos", "noWindow", "lost"] as const;

export const waitingMembers = [
  "groupOf", "printLine", "rowText", "stalledText", "historyLabel", "stopped", "wokenBecause", "abandoned", "startsAtOnce", "askToWait",
  "check", "snooze", "decideWakes", "wakeDetail", "askToScheduleLongWait", "parkOnUnansweredRelay",
] as const satisfies readonly (keyof PluginWaiting)[];

export function waitingOf(value: unknown, dir?: string): PluginWaiting | string | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object") return "waiting must return an object.";
  const record = value as Record<string, unknown>;
  const missing = waitingMembers.filter(name => typeof record[name] !== "function");
  if (missing.length > 0) return `waiting needs ${missing.join(", ")}.`;
  const groups = record.groups;
  const validGroups = Array.isArray(groups) && groups.every(group => group && typeof group === "object" && typeof group.id === "string" && group.id
    && typeof group.title === "string" && group.title && typeof group.print === "string");
  if (!validGroups) return "waiting.groups must be a list of { id, title, print }.";
  const ids = (groups as WaitGroup[]).map(group => group.id);
  const taken = ids.filter((id, index) => (coreLineGroups as readonly string[]).includes(id) || ids.indexOf(id) !== index);
  if (taken.length > 0) return `waiting.groups uses ids that are taken: ${[...new Set(taken)].join(", ")}.`;
  const steps = record.steps;
  if (steps !== undefined) {
    if (!Array.isArray(steps) || !steps.every(step => step && (step.act === "snooze" || step.act === "schedule")
      && typeof step.label === "string" && step.label.trim() && typeof step.says === "string")
      || new Set(steps.map(step => step.act)).size !== steps.length) return "waiting.steps must contain distinct snooze or schedule actions with label and says.";
  }
  const page = record.page;
  if (page !== undefined) {
    const problem = "waiting.page must name an .html file inside the plugin folder.";
    if (typeof page !== "string" || !page.endsWith(".html") || isAbsolute(page)) return problem;
    if (dir) {
      try {
        const file = realpathSync(join(dir, page));
        if (relative(realpathSync(dir), file).startsWith("..") || !statSync(file).isFile()) return problem;
      } catch { return problem; }
    }
  }
  const cli = record.cli as { name?: unknown; run?: unknown } | undefined;
  if (cli !== undefined && (!cli || typeof cli.name !== "string" || typeof cli.run !== "function")) return "waiting.cli must be { name, summary, run }.";
  return value as PluginWaiting;
}
