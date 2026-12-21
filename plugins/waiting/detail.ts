import type { PendingStart, WaitingApi, WakeDetail } from "passe/plugin-api";
import { wakeOf } from "./wake.ts";

export function wakeDetail(passe: WaitingApi, one: PendingStart): WakeDetail {
  const handoff = passe.pending.note(one.key);
  const impact = handoff?.match(/^Why wake: ([^\r\n]+)/im)?.[1]?.trim();
  const taskTitle = one.task ? passe.taskTitle(one.task) : undefined;
  return { taskTitle, handoff, impact, why: readyBecause(one.wake) };
}

export function readyBecause(value: unknown): string {
  const wake = wakeOf(value);
  if (!wake) return "";
  if ("command" in wake) return wake.waitingOn ?? `${wake.command} exited 0`;
  if ("relay" in wake) return "you answered its relay window";
  return "its snooze ended";
}
