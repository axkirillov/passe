import { validHarnessId } from "../../src/harness-models.ts";
import type { WakeChoice } from "../../src/actions.ts";
import type { Result } from "../../src/lifecycle.ts";
import type { Parked } from "../../src/parked.ts";

export function decideWakes(input: unknown, until: unknown, available: readonly Parked[], wake: (key: string) => Result, snooze: (key: string, at: number) => Result): Result {
  if (!Array.isArray(input) || !input.length || !input.every(isChoice)) return { ok: false, why: "Choose sessions from the wake card." };
  if (typeof until !== "number" || !Number.isFinite(until) || (input.some(one => !one.wake) && until <= Date.now())) return { ok: false, why: "Choose a snooze time in the future." };
  const records = new Map(available.map(one => [one.key, one]));
  for (const choice of input) {
    const one = records.get(choice.key);
    if (!one || one.agent !== choice.agent || one.sessionId !== choice.sessionId || one.readyAt !== choice.readyAt) return { ok: false, why: "The ready sessions changed. Check the list and try again. Nothing was started or snoozed." };
    records.delete(choice.key);
  }
  const failures: string[] = [];
  for (const one of input) {
    try {
      const result = one.wake ? wake(one.key) : snooze(one.key, until);
      if (!result.ok) failures.push(result.why);
    } catch { failures.push(`${one.key} could not be ${one.wake ? "woken" : "snoozed"}.`); }
  }
  return failures.length ? { ok: false, why: failures.join("\n") } : { ok: true, note: "Wake choices applied." };
}

function isChoice(one: unknown): one is WakeChoice {
  return typeof one === "object" && one !== null && "key" in one && typeof one.key === "string" && "wake" in one && typeof one.wake === "boolean" && "readyAt" in one && typeof one.readyAt === "number" && "agent" in one && validHarnessId(one.agent) && "sessionId" in one && typeof one.sessionId === "string";
}
