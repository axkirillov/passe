import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type { Worker } from "node:worker_threads";
import { roundReader } from "./round-reader.ts";

class FakeWorker extends EventEmitter {
  messages: number[] = [];
  referenced = true;
  terminated = 0;
  failPost = false;
  postMessage(id: number) {
    if (this.failPost) throw new Error("post failed");
    this.messages.push(id);
  }
  ref() { this.referenced = true; }
  unref() { this.referenced = false; }
  async terminate() { this.terminated++; return 0; }
  reply(index: number, value: object) { this.emit("message", { id: this.messages[index], ...value }); }
}
const workers: FakeWorker[] = [];
let failCreate = false;
const reader = roundReader("fixture", () => {
  if (failCreate) throw new Error("create failed");
  const worker = new FakeWorker();
  workers.push(worker);
  return worker as unknown as Worker;
});
const inventory = { workflows: [], expos: [{ dir: "first", pid: 1, sessionId: "one", started: 0 }] };
const cancelled = new AbortController();
cancelled.abort();
await assert.rejects(reader.read(cancelled.signal), /aborted/);
assert.equal(workers.length, 0);
failCreate = true;
await assert.rejects(reader.read(), /create failed/);
failCreate = false;
const controller = new AbortController();
const first = reader.read(controller.signal);
const second = reader.read();
assert.equal(workers.length, 1);
const worker = workers[0];
assert.equal(worker.referenced, true);
worker.reply(1, { inventory: { workflows: [], expos: [] } });
assert.deepEqual(await second, { workflows: [], expos: [] });
assert.equal(worker.referenced, true);
worker.reply(0, { inventory });
assert.deepEqual(await first, inventory);
assert.equal(worker.referenced, false);
controller.abort();
assert.equal(worker.terminated, 0, "completed reads detach their abort handlers");

const error = reader.read();
worker.reply(2, { error: "inventory unreadable" });
await assert.rejects(error, /unreadable/);
const malformed = reader.read();
worker.reply(3, {});
await assert.rejects(malformed, /no result/);
const next = reader.read();
worker.reply(4, { inventory });
assert.deepEqual(await next, inventory, "a failed inventory does not poison the worker");

const aborter = new AbortController();
const aborted = assert.rejects(reader.read(aborter.signal), /aborted/);
const sibling = assert.rejects(reader.read(), /aborted/);
aborter.abort();
await Promise.all([aborted, sibling]);
assert.equal(worker.terminated, 1, "cancellation ends blocking worker I/O and rejects all pending callers");
const restarted = reader.read();
assert.equal(workers.length, 2);
worker.reply(5, { inventory });
worker.emit("error", new Error("late old error"));
worker.emit("exit", 1);
workers[1].reply(0, { inventory });
assert.deepEqual(await restarted, inventory, "old worker messages cannot affect the replacement");

const crash = assert.rejects(reader.read(), /crashed/);
workers[1].emit("error", new Error("crashed"));
await crash;
const exited = assert.rejects(reader.read(), /exited \(0\)/);
workers[2].emit("exit", 0);
await exited;
const warm = reader.read();
workers[3].reply(0, { inventory });
await warm;
workers[3].failPost = true;
await assert.rejects(reader.read(), /post failed/);
const stopping = assert.rejects(reader.read(), /stopped/);
reader.stop();
await stopping;
reader.stop();
await assert.rejects(reader.read(), /stopped/);
assert.equal(workers.length, 5);
assert.ok(workers.every(one => one.terminated === 1));
console.log("ok   worker reuse, overlapping replies, failures, cancellation, late messages, restart and shutdown");
