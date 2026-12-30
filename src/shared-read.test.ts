import assert from "node:assert/strict";
import { setImmediate as settle } from "node:timers/promises";

import { keyedTurns } from "./keyed-turns.ts";
import { sharedRead } from "./shared-read.ts";
import { overlapMs } from "./stall-detail.ts";

{
  const started: { resolve(value: number): void; reject(error: Error): void }[] = [];
  const read = sharedRead(() => new Promise<number>((resolve, reject) => started.push({ resolve, reject })));
  const first = [read(), read()];
  await settle();
  assert.equal(started.length, 1, "callers that ask together share one read");
  const later = [read(), read()];
  await settle();
  assert.equal(started.length, 1, "reads do not overlap");
  started[0].resolve(1);
  assert.deepEqual(await Promise.all(first), [1, 1]);
  await settle();
  assert.equal(started.length, 2, "a caller never gets a read that began before it asked");
  started[1].reject(new Error("broken"));
  assert.deepEqual((await Promise.allSettled(later)).map(one => one.status), ["rejected", "rejected"]);
  const after = read();
  await settle();
  started[2].resolve(3);
  assert.equal(await after, 3, "a failed read does not stop the next one");
}
{
  const take = keyedTurns(2);
  const order: string[] = [];
  const one = await take("a");
  const two = await take("a");
  const third = take("a").then(done => { order.push("third"); return done; });
  const other = await take("b");
  await settle();
  assert.equal(order.join(), "", "a full key waits while another key goes ahead");
  one();
  one();
  const three = await third;
  const fourth = take("a").then(done => { order.push("fourth"); return done; });
  await settle();
  assert.equal(order.join(), "third", "releasing twice frees one place");
  two();
  (await fourth)();
  three();
  other();
  (await take("a"))();
}
assert.equal(overlapMs([{ startedAt: 0, ms: 50 }, { startedAt: 90, ms: 20 }, { startedAt: 195, ms: 50 }, { startedAt: 300, ms: 5 }], 100, 200), 15);
console.log("ok   shared reads, keyed turns and collection overlap");
