import assert from "node:assert/strict";
import { setImmediate as pause } from "node:timers/promises";

import { refreshQueue } from "./refresh-queue.ts";

type Read = { resolve: (value: number) => void; reject: (error: Error) => void; signal: AbortSignal };
const reads: Read[] = [];
const published: number[] = [];
const errors: unknown[] = [];
const following: boolean[] = [];
let onPublish: ((value: number) => boolean) | undefined;
const queue = refreshQueue({
  read: (signal) => new Promise<number>((resolve, reject) => { reads.push({ resolve, reject, signal }); }),
  publish: (value, followUp) => { published.push(value); following.push(followUp); return onPublish?.(value) ?? true; },
  failed: error => errors.push(error),
});

const first = queue.request(true);
assert.equal(queue.request(true), first);
assert.equal(queue.request(), first);
assert.equal(reads.length, 0, "requests in one turn coalesce before starting subprocesses");
await pause();
assert.equal(reads.length, 1);
reads.shift()!.resolve(1);
assert.equal(await first, true);
assert.deepEqual(published, [1]);

const changed = queue.request();
await pause();
assert.equal(queue.request(true), changed);
assert.equal(queue.request(), changed);
reads.shift()!.resolve(2);
await pause();
assert.deepEqual(published, [1], "do not publish a read invalidated while it was pending");
assert.equal(reads.length, 1, "one follow-up replaces all requests received during a read");
reads.shift()!.resolve(3);
assert.equal(await changed, true);
assert.deepEqual(published, [1, 3]);

onPublish = value => value !== 4;
const rescan = queue.request();
await pause();
reads.shift()!.resolve(4);
await pause();
assert.equal(reads.length, 1, "publication can require another fresh read after settling actions");
reads.shift()!.resolve(5);
assert.equal(await rescan, true);
assert.deepEqual(following.slice(-2), [false, true], "only the follow-up skips repeated settle actions");

onPublish = value => { if (value === 6) void queue.request(true); return true; };
const reentrant = queue.request();
await pause();
reads.shift()!.resolve(6);
await pause();
assert.equal(reads.length, 1, "a request inside publication must not be lost");
reads.shift()!.resolve(7);
assert.equal(await reentrant, true);
assert.deepEqual(following.slice(-2), [false, false], "a new change requests its own settle pass");
let late: Promise<boolean> | undefined;
onPublish = value => {
  if (value === 70) queueMicrotask(() => { late = queue.request(true); });
  return true;
};
const finishing = queue.request();
await pause();
reads.shift()!.resolve(70);
assert.equal(await finishing, true);
await pause();
assert.equal(reads.length, 1, "a request queued during publication cannot be lost while the prior promise is finishing");
assert.notEqual(late, finishing);
reads.shift()!.resolve(71);
assert.equal(await late, true);
onPublish = undefined;

const failure = new Error("fixture failed");
const rejected = queue.request();
await pause();
reads.shift()!.reject(failure);
assert.equal(await rejected, false);
assert.deepEqual(errors, [failure]);
const recovered = queue.request();
await pause();
reads.shift()!.resolve(8);
assert.equal(await recovered, true, "a later scheduled read retries after failure");
assert.equal(published.at(-1), 8);

const replacedFailure = queue.request();
await pause();
void queue.request(true);
reads.shift()!.reject(failure);
await pause();
assert.deepEqual(errors, [failure], "an obsolete failure cannot mark a newer request failed");
reads.shift()!.resolve(9);
assert.equal(await replacedFailure, true);

let timedRead: Read | undefined;
let timedPublications = 0;
let timedFailures = 0;
const timed = refreshQueue({
  read: signal => new Promise<number>((resolve, reject) => { timedRead = { resolve, reject, signal }; }),
  publish: () => { timedPublications++; return true; },
  timeoutDetail: () => timedRead?.signal.aborted ? "already cancelled" : "session rows",
  failed: error => { assert.match(String(error), /timed out: session rows/); timedFailures++; },
  timeoutMs: 10,
});
const keepAlive = setInterval(() => {}, 1000);
try {
  assert.equal(await timed.request(), false);
  assert.equal(timedRead!.signal.aborted, true, "deadlines abort subprocess reads");
  timedRead!.resolve(100);
  await pause();
  assert.equal(timedPublications, 0, "late results cannot publish after timeout");
  assert.equal(timedFailures, 1);
  const retry = timed.request();
  await pause();
  timedRead!.resolve(101);
  assert.equal(await retry, true);
  assert.equal(timedPublications, 1);
} finally {
  clearInterval(keepAlive);
  timed.stop();
}

const stopping = queue.request();
await pause();
const cancelled = reads.shift()!;
queue.stop();
assert.equal(cancelled.signal.aborted, true);
cancelled.resolve(10);
assert.equal(await stopping, false);
assert.equal(published.at(-1), 9);
assert.equal(await queue.request(true), false);
assert.equal(reads.length, 0);
console.log("ok   refresh requests coalesce, discard obsolete reads, retry changes, abort timeouts and stop without late publication");
