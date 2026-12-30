import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type { Worker } from "node:worker_threads";

import { expoEnder } from "./expo-ender.ts";
import { lineReader } from "./line-reader.ts";
import { roundReader } from "./round-reader.ts";
import { workerRequests } from "./worker-requests.ts";

class FakeWorker extends EventEmitter {
  ended = false;
  sent: (number | { id: number })[] = [];
  ref() {}
  unref() {}
  postMessage(message: number | { id: number }) { this.sent.push(message); }
  terminate() { this.ended = true; return Promise.resolve(0); }
  answer(reply: object) {
    const last = this.sent.at(-1)!;
    this.emit("message", { id: typeof last === "number" ? last : last.id, ...reply });
  }
}

const turn = () => new Promise(resolve => setImmediate(resolve));

async function check(name: string, reply: object, make: (create: () => Worker) => { ask(): Promise<unknown>; renew(): void }) {
  const workers: FakeWorker[] = [];
  const reader = make(() => {
    const worker = new FakeWorker();
    workers.push(worker);
    return worker as unknown as Worker;
  });
  reader.renew();
  const first = reader.ask();
  await turn();
  reader.renew();
  assert.equal(workers[0].ended, false, `${name}: a running job is not cut off`);
  workers[0].answer(reply);
  await first;
  assert.equal(workers[0].ended, true, `${name}: the old worker ends after its job`);
  const second = reader.ask();
  await turn();
  assert.equal(workers.length, 2, `${name}: the next request starts a new worker`);
  workers[1].answer(reply);
  await second;
  assert.equal(workers[1].ended, false, `${name}: one renewal replaces one worker`);
  reader.renew();
  assert.equal(workers[1].ended, true, `${name}: an idle worker ends at once`);
}

{
  const workers: FakeWorker[] = [];
  const requests = workerRequests<{ check: string }, { kind: "check" }>("fixture", "closed", String, () => {
    const worker = new FakeWorker();
    workers.push(worker);
    return worker as unknown as Worker;
  });
  const first = requests.request({ kind: "check" });
  requests.renew();
  const second = requests.request({ kind: "check" });
  requests.renew();
  const third = requests.request({ kind: "check" });
  assert.deepEqual(workers.map(worker => worker.sent.length), [1, 1, 1]);
  workers[0].emit("error", new Error("old generation failed"));
  await assert.rejects(first, /old generation failed/);
  workers[1].answer({ value: "middle" });
  assert.equal(await second, "middle");
  assert.deepEqual(workers.map(worker => worker.ended), [true, true, false]);
  workers[2].answer({ value: "new" });
  assert.equal(await third, "new");
  requests.stop();
}

await check("requests", { value: null }, create => {
  const worker = workerRequests<{ check: null }, { kind: "check" }>("fixture", "closed", String, create);
  return { ask: () => worker.request({ kind: "check" }), renew: worker.renew };
});
await check("rounds", { inventory: {} }, create => {
  const reader = roundReader("fixture", create);
  return { ask: () => reader.read(), renew: reader.renew };
});
await check("line", { line: {} }, create => {
  const reader = lineReader("fixture", create);
  return { ask: () => reader.scan({} as never), renew: reader.renew };
});
await check("expo", {}, create => {
  const ender = expoEnder("fixture", create);
  return { ask: () => ender.end({ cwd: "/", address: "", dir: "/" }), renew: ender.renew };
});
console.log("ok   workers are replaced once their current job finishes");

{
  const workers: FakeWorker[] = [];
  const reader = workerRequests<{ read: string }, { kind: "read" }>("fixture", "closed", String, () => {
    const worker = new FakeWorker();
    workers.push(worker);
    return worker as unknown as Worker;
  });
  const first = reader.request({ kind: "read" });
  reader.renew();
  const second = reader.request({ kind: "read" });
  assert.equal(workers.length, 2);
  assert.equal(workers[0].ended, false);
  workers[1].answer({ value: "fresh" });
  assert.equal(await second, "fresh");
  workers[0].answer({ value: "earlier" });
  assert.equal(await first, "earlier");
  assert.equal(workers[0].ended, true);
  assert.equal(workers[1].ended, false);
  const old = assert.rejects(reader.request({ kind: "read" }), /closed/);
  reader.renew();
  const fresh = assert.rejects(reader.request({ kind: "read" }), /closed/);
  reader.stop();
  await Promise.all([old, fresh]);
  assert.ok(workers.every(worker => worker.ended));
}
