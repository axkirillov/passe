import type { WakeDetail } from "./actions.ts";
import type { Result } from "./lifecycle.ts";
import type { Session } from "./line.ts";
import type { Parked } from "./parked.ts";
import type { ParkingLookup } from "./parking-target.ts";
import type { SendLater } from "./send.ts";

export type WaitAsk = { how: "snooze"; at: number } | { how: "schedule"; condition: string } | { how: "until"; command: string; waitingOn: string; everyMs?: number };
export type StopAsk = { how: "park" } | WaitAsk;
export type WaitCheck = { now: number; everyMs: number; timeoutMs: number; busy?: Set<string>; records?: Parked[] };
export type WaitGroup = { id: string; title: string; print: string };

export const coreLineGroups = ["relay", "working", "parked", "promptUp", "idle", "expos", "noWindow", "lost"] as const;

export type PluginWaiting = {
  groups: readonly WaitGroup[];
  groupOf(record: Pick<Parked, "wake">): string | undefined;
  printLine(record: Pick<Parked, "wake" | "checkedAt" | "readyAt">, now: number): string;
  rowText(record: Pick<Parked, "wake" | "readyAt">): string;
  stalledText(record: Pick<Parked, "wake" | "checkedAt" | "readyAt" | "parkedAt">, now: number, everyMs: number): string | undefined;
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
  "groupOf", "printLine", "rowText", "stalledText", "historyLabel", "stopped", "wokenBecause", "abandoned", "startsAtOnce", "askToWait",
  "check", "snooze", "decideWakes", "wakeDetail", "askToScheduleLongWait", "parkOnUnansweredRelay",
] as const satisfies readonly (keyof PluginWaiting)[];

export function waitingOf(value: unknown): PluginWaiting | string | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object") return "waiting must be an object.";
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
  return value as PluginWaiting;
}
