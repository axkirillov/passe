import type { PendingStart, RelayOutcome, Result, WaitingApi } from "passe/plugin-api";
import { when } from "./when.ts";
import { wakeOf } from "./wake.ts";

export type Run = (command: string, cwd: string, timeoutMs: number) => Promise<boolean>;

export type Checking = { now: number; everyMs?: number; timeoutMs?: number; run?: Run; answer?: (round: string) => RelayOutcome; busy?: Set<string>; records?: PendingStart[] };

export async function checkSchedules(passe: WaitingApi, { now, everyMs, timeoutMs, run = passe.run, answer = passe.relayOutcome, busy = new Set(), records = passe.pending.waiting() }: Checking): Promise<PendingStart[]> {
  const settings = everyMs === undefined || timeoutMs === undefined ? passe.settings() : undefined;
  const every = everyMs ?? settings!.everySeconds * 1000;
  const timeout = timeoutMs ?? settings!.timeoutSeconds * 1000;
  const due = records.filter((one) => wakeOf(one.wake) && one.readyAt === undefined && !busy.has(one.key) && dueToCheck(one, now, every));
  const results = await Promise.all(due.map(async (one) => {
    busy.add(one.key);
    try {
      const wake = wakeOf(one.wake)!;
      if ("relay" in wake) {
        const outcome = answer(wake.relay).kind;
        if (outcome === "closed") { passe.pending.clearWake(one.key); return undefined; }
        return passe.pending.checked(one.key, Date.now(), outcome === "answered");
      }
      const ready = "command" in wake ? await run(wake.command, one.cwd, timeout) : now >= wake.at;
      return passe.pending.checked(one.key, Date.now(), ready);
    } finally { busy.delete(one.key); }
  }));
  return results.filter((one): one is PendingStart => one?.readyAt !== undefined);
}

function dueToCheck(one: PendingStart, now: number, everyMs: number): boolean {
  const wake = wakeOf(one.wake)!;
  if ("relay" in wake) return true;
  if (!("command" in wake)) return now >= wake.at;
  return one.checkedAt === undefined || now - one.checkedAt >= (wake.everyMs ?? everyMs);
}

export function ready(records: readonly PendingStart[]): PendingStart[] {
  return records.filter((one) => one.readyAt !== undefined).sort((a, b) => a.readyAt! - b.readyAt!);
}

export function snooze(passe: WaitingApi, key: string, at: number): Result {
  const record = passe.pending.read(key);
  if (!record?.wake) return { ok: false, why: "that session is not scheduled any more." };
  passe.pending.setWake(key, { at });
  return { ok: true, note: `${record.worktree} is snoozed until ${when(at)}.` };
}
