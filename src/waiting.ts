import { readFileSync } from "node:fs";
import { join } from "node:path";

import { waiting as bundled } from "../plugins/waiting/index.ts";
import type { WakeDetail } from "./actions.ts";
import type { Result } from "./lifecycle.ts";
import type { Session } from "./line.ts";
import type { Parked } from "./parked.ts";
import type { ParkingLookup } from "./parking-target.ts";
import { pluginsDir } from "./paths.ts";
import type { SendLater } from "./send.ts";

export type WaitAsk = { how: "snooze"; at: number } | { how: "schedule"; condition: string } | { how: "until"; command: string; waitingOn: string; everyMs?: number };
export type StopAsk = { how: "park" } | WaitAsk;
export type WaitCheck = { now: number; everyMs: number; timeoutMs: number; busy?: Set<string>; records?: Parked[] };
export type WaitGroup = { id: string; print: string };

export type PluginWaiting = {
  groups: readonly WaitGroup[];
  groupOf(record: Pick<Parked, "wake">): string | undefined;
  printLine(record: Pick<Parked, "wake" | "checkedAt" | "readyAt">, now: number): string;
  historyLabel(record: Parked): string;
  stopped(record: Parked): string;
  wokenBecause(record: Parked): string;
  abandoned(record: Parked, live: Session): boolean;
  startsAtOnce(record: Parked): boolean;
  askToWait(session: Session, ask: WaitAsk, send: SendLater, lookup?: ParkingLookup & { acceptOriginal?: (row: Session) => Promise<Session> }): Promise<Result>;
  check(run: WaitCheck): Promise<Parked[]>;
  snooze(key: string, at: number): Result;
  decideWakes(choices: unknown, until: unknown, available: readonly Parked[], wake: (key: string) => Result, snooze: (key: string, at: number) => Result): Result;
  wakeDetail(record: Parked): WakeDetail;
  askToScheduleLongWait(session: Session, asked: Map<string, number>, lastSeenOnRelay: Map<string, number>, send: SendLater): Promise<boolean>;
  parkOnUnansweredRelay(session: Session, asked: Set<string>, send: SendLater): Promise<boolean>;
};

export const waitingMembers = [
  "groupOf", "printLine", "historyLabel", "stopped", "wokenBecause", "abandoned", "startsAtOnce", "askToWait",
  "check", "snooze", "decideWakes", "wakeDetail", "askToScheduleLongWait", "parkOnUnansweredRelay",
] as const satisfies readonly (keyof PluginWaiting)[];

export function waitingOf(value: unknown): PluginWaiting | string | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object") return "waiting must be an object.";
  const record = value as Record<string, unknown>;
  const missing = waitingMembers.filter(name => typeof record[name] !== "function");
  if (missing.length > 0) return `waiting needs ${missing.join(", ")}.`;
  const groups = record.groups;
  const validGroups = Array.isArray(groups) && groups.every(group => group && typeof group === "object" && typeof group.id === "string" && group.id && typeof group.print === "string");
  if (!validGroups) return "waiting.groups must be a list of { id, print }.";
  return value as PluginWaiting;
}

export function waitingSettingsFile(dir = pluginsDir()): string {
  return join(dir, "waiting", "plugin.json");
}

export function waitingEnabled(file = waitingSettingsFile()): boolean {
  let text: string;
  try { text = readFileSync(file, "utf8"); }
  catch { return true; }
  const settings: unknown = JSON.parse(text);
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) throw new Error(`${file} must be an object.`);
  const { enabled } = settings as Record<string, unknown>;
  if (enabled !== undefined && typeof enabled !== "boolean") throw new Error(`${file}: enabled must be true or false.`);
  return enabled !== false;
}

let chosen: { waiting: PluginWaiting | undefined } | undefined;

function fallback(): PluginWaiting | undefined {
  try { return waitingEnabled() ? bundled : undefined; }
  catch (error) {
    process.stderr.write(`passe: ${error instanceof Error ? error.message : String(error)} Waiting stays on.\n`);
    return bundled;
  }
}

export function waiting(): PluginWaiting | undefined {
  chosen ??= { waiting: fallback() };
  return chosen.waiting;
}

export function useWaiting(installed: PluginWaiting | undefined): void {
  chosen = { waiting: installed ?? fallback() };
}
