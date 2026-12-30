import type { Parked } from "./parked.ts";

type Refusal = { request: string; count: number; retryAt: number };

const firstWaitMs = 5_000;
const longestWaitMs = 2 * 60_000;
const refusals = new Map<string, Refusal>();

const requestIdOf = (one: Parked) => JSON.stringify([one.askedAt, one.notedAt, one.mode, one.sessionId, one.pid]);

function refusalOf(one: Parked): Refusal | undefined {
  const refusal = refusals.get(one.key);
  return refusal?.request === requestIdOf(one) ? refusal : undefined;
}

export function closeHeldBack(one: Parked, now: number): boolean {
  const refusal = refusalOf(one);
  return refusal !== undefined && now < refusal.retryAt;
}

export function closeAnswered(one: Parked, ok: boolean, now: number): void {
  if (ok) {
    refusals.delete(one.key);
    return;
  }
  const count = (refusalOf(one)?.count ?? 0) + 1;
  refusals.set(one.key, { request: requestIdOf(one), count, retryAt: now + Math.min(firstWaitMs * 2 ** (count - 1), longestWaitMs) });
}
