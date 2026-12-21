import { wakeOf, type Waits } from "./wake.ts";
import { ago, when } from "./when.ts";

export { ago, when };

export const wakeGroups = ["scheduled", "waiting"] as const;
export type WakeGroup = typeof wakeGroups[number];

export function wakeGroup(value: unknown): WakeGroup | undefined {
  const wake = wakeOf(value);
  if (!wake) return undefined;
  return "at" in wake ? "scheduled" : "waiting";
}

export function nineTomorrow(now: number): number {
  const at = new Date(now);
  at.setDate(at.getDate() + 1);
  at.setHours(9, 0, 0, 0);
  return at.getTime();
}

export function nineNextMonday(now: number): number {
  const at = new Date(now);
  const ahead = ((8 - at.getDay()) % 7) || 7;
  at.setDate(at.getDate() + ahead);
  at.setHours(9, 0, 0, 0);
  return at.getTime();
}

export function parseWhen(text: string, now: number): number | undefined {
  const said = text.trim().toLowerCase();
  const span = /^(\d+)\s*(m|min|h|d)$/.exec(said);
  if (span) return Number(span[1]) === 0 ? undefined : now + Number(span[1]) * { m: 60_000, min: 60_000, h: 3_600_000, d: 86_400_000 }[span[2] as "m" | "min" | "h" | "d"];
  const onDay = /^([a-z]+)\s+(\d{1,2}):(\d{2})$/.exec(said);
  if (onDay) return onWeekday(onDay[1]!, Number(onDay[2]), Number(onDay[3]), now);
  const time = /^(?:(\d{4})-(\d{2})-(\d{2})\s+)?(\d{1,2}):(\d{2})$/.exec(said);
  if (!time) return undefined;
  const [, year, month, day, hour, minute] = time;
  if (Number(hour) > 23 || Number(minute) > 59) return undefined;
  const at = new Date(now);
  if (year) at.setFullYear(Number(year), Number(month) - 1, Number(day));
  at.setHours(Number(hour), Number(minute), 0, 0);
  if (!year && at.getTime() <= now) at.setDate(at.getDate() + 1);
  return at.getTime() > now ? at.getTime() : undefined;
}

const weekdays = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

function onWeekday(word: string, hour: number, minute: number, now: number): number | undefined {
  const day = word.length >= 3 ? weekdays.findIndex((name) => name.startsWith(word)) : -1;
  if (day < 0 || hour > 23 || minute > 59) return undefined;
  const at = new Date(now);
  at.setDate(at.getDate() + ((day - at.getDay() + 7) % 7));
  at.setHours(hour, minute, 0, 0);
  if (at.getTime() <= now) at.setDate(at.getDate() + 7);
  return at.getTime();
}

export function waitingFor(wake: { command: string; waitingOn?: string }): string {
  return wake.waitingOn?.trim() || wake.command;
}

export function answerAwaited(wake: { relay: string; document?: string }): string {
  return `your answer in the relay window ${wake.document ?? wake.relay}`;
}

const cadenceUnits = { m: 60_000, h: 3_600_000, d: 86_400_000 } as const;

export const everyFormats = "a whole number and one unit: 30m, 2h or 1d";

export function parseEvery(text: string): number | undefined {
  const span = /^(\d+)(m|h|d)$/.exec(text.trim().toLowerCase());
  if (!span || Number(span[1]) === 0) return undefined;
  return Number(span[1]) * cadenceUnits[span[2] as keyof typeof cadenceUnits];
}

export function cadence(everyMs: number): string {
  if (everyMs === cadenceUnits.d) return "daily";
  if (everyMs === cadenceUnits.h) return "hourly";
  if (everyMs % cadenceUnits.d === 0) return `every ${everyMs / cadenceUnits.d}d`;
  if (everyMs % cadenceUnits.h === 0) return `every ${everyMs / cadenceUnits.h}h`;
  return `every ${Math.round(everyMs / cadenceUnits.m)}m`;
}

function checksAt(wake: { everyMs?: number }): string {
  return wake.everyMs === undefined ? "" : `, checks ${cadence(wake.everyMs)}`;
}

export function waitLine(one: Waits, now: number): string {
  const wake = wakeOf(one.wake);
  if (!wake) return "";
  if (one.readyAt !== undefined || !("command" in wake)) return rowWait(one);
  const last = one.checkedAt === undefined ? "not checked yet" : `checked ${ago(now - one.checkedAt)} ago, not yet`;
  return `waits for: ${waitingFor(wake)} — ${last}${checksAt(wake)}`;
}

export function rowWait(one: Waits): string {
  const wake = wakeOf(one.wake);
  if (!wake) return "";
  if ("at" in wake) {
    const at = when(wake.at);
    return one.readyAt === undefined ? `wake at ${at}` : `ready to wake: scheduled for ${at}`;
  }
  if ("relay" in wake) return one.readyAt === undefined ? `waits for ${answerAwaited(wake)}` : `ready to wake: you answered the relay window ${wake.document ?? wake.relay}`;
  if (one.readyAt !== undefined) return `ready to wake: ${wake.waitingOn || `${wake.command} exited 0`}`;
  return waitingFor(wake) + checksAt(wake);
}

const missedChecksBeforeStalled = 3;

export function stalledCheck(one: Waits, now: number, everyMs: number): string | undefined {
  const wake = wakeOf(one.wake);
  if (!wake || !("command" in wake) || one.readyAt !== undefined) return undefined;
  const since = one.checkedAt ?? one.parkedAt;
  if (since === undefined || now - since <= missedChecksBeforeStalled * (wake.everyMs ?? everyMs)) return undefined;
  return one.checkedAt === undefined ? "not checked yet" : `last checked ${ago(now - one.checkedAt)} ago`;
}
