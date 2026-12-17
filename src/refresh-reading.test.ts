import assert from "node:assert/strict";
import type { LineReading } from "./line.ts";
import type { RoundInventory } from "./round-inventory.ts";
import { readRefreshSnapshot } from "./refresh-reading.ts";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function fixture() {
  const line = deferred<LineReading>();
  const rounds = deferred<RoundInventory>();
  const controller = new AbortController();
  const signals: AbortSignal[] = [];
  const promise = readRefreshSnapshot(controller.signal,
    signal => { signals.push(signal); return rounds.promise; },
    signal => { signals.push(signal); return line.promise; });
  const reading = { startedAt: 0, current: () => !signals[0].aborted, scan: () => { throw new Error("not needed"); }, tmuxUp: true };
  const inventory = { workflows: [], expos: [{ dir: "round", hostPhase: null, pid: 1, sessionId: "expo", started: 0, cwd: "/nowhere", agent: "claude" as const }], routedExpos: [] };
  assert.equal(signals.length, 2, "both readers start without waiting for the other");
  assert.equal(signals[0], signals[1]);
  return { line, rounds, controller, signals, promise, reading, inventory };
}
for (const order of ["line", "rounds"] as const) {
  const f = fixture();
  let done = false;
  void f.promise.then(() => { done = true; });
  if (order === "line") f.line.resolve(f.reading);
  else f.rounds.resolve(f.inventory);
  await Promise.resolve();
  assert.equal(done, false);
  f.line.resolve(f.reading);
  f.rounds.resolve(f.inventory);
  const reading = await f.promise;
  assert.equal(reading.inventory, f.inventory);
  assert.equal(reading.scan, f.reading.scan);
  assert.equal(reading.tmuxUp, true);
  assert.equal(reading.current(), true, "successful paired reads must not abort their freshness token");
  f.controller.abort();
  assert.equal(reading.current(), false);
}
for (const failed of ["line", "rounds"] as const) {
  const f = fixture();
  f[failed].reject(new Error(`${failed} failed`));
  await assert.rejects(f.promise, new RegExp(`${failed} failed`));
  assert.ok(f.signals.every(signal => signal.aborted), "failure cancels the other read");
  f.line.resolve(f.reading);
  f.rounds.resolve(f.inventory);
}
const f = fixture();
f.controller.abort();
f.line.resolve(f.reading);
f.rounds.resolve(f.inventory);
assert.equal((await f.promise).current(), false, "late transport results after cancellation cannot authorize actions");
console.log("ok   parallel line/inventory reads wait for both, retain freshness and cancel on failure or abort");
