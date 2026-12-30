import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type { Worker } from "node:worker_threads";
import { taskReader, type TaskRead } from "./task-reader.ts";

class FakeWorker extends EventEmitter {
  messages: { id: number; request: TaskRead }[] = [];
  referenced = true;
  terminated = 0;
  failPost = false;
  postMessage(message: { id: number; request: TaskRead }) {
    if (this.failPost) throw new Error("post failed");
    this.messages.push(message);
  }
  ref() { this.referenced = true; }
  unref() { this.referenced = false; }
  async terminate() { this.terminated++; return 0; }
  reply(index: number, value: object) { this.emit("message", { id: this.messages[index].id, ...value }); }
}
const workers: FakeWorker[] = [];
let failCreate = false;
const reader = taskReader("fixture", () => {
  if (failCreate) throw new Error("create failed");
  const worker = new FakeWorker();
  workers.push(worker);
  return worker as unknown as Worker;
});
const list: TaskRead = { kind: "list", owners: [] };

failCreate = true;
await assert.rejects(reader.read(list), /create failed/);
assert.equal(workers.length, 0);
failCreate = false;

const first = reader.read(list);
const second = reader.read({ kind: "texts", ids: ["a"] });
assert.equal(workers.length, 1, "one worker serves every read");
const worker = workers[0];
assert.equal(worker.referenced, true);
assert.deepEqual(worker.messages.map(message => message.request), [list, { kind: "texts", ids: ["a"] }]);
assert.deepEqual(worker.messages.map(message => message.id), [1, 2]);
worker.reply(1, { value: [{ id: "a", text: "words" }] });
assert.deepEqual(await second, [{ id: "a", text: "words" }]);
assert.equal(worker.referenced, true, "a read still pending keeps the worker referenced");
worker.reply(0, { value: { books: [], warnings: [] } });
assert.deepEqual(await first, { books: [], warnings: [] });
assert.equal(worker.referenced, false, "an idle worker does not keep the app alive");

const failed = reader.read({ kind: "requests", ids: [] });
worker.reply(2, { error: "request store unreadable" });
await assert.rejects(failed, /request store unreadable/);
const next = reader.read({ kind: "requests", ids: [] });
worker.emit("message", { id: 999, value: "stray" });
worker.reply(3, { value: { a: "reply" } });
assert.deepEqual(await next, { a: "reply" }, "a failed read does not poison the worker");
assert.equal(worker.terminated, 0);

const crash = assert.rejects(reader.read({ kind: "detail", task: "t", sessions: [] }), /crashed/);
worker.emit("error", new Error("crashed"));
await crash;
assert.equal(worker.terminated, 1, "a crashed worker is terminated");
const restarted = reader.read(list);
assert.equal(workers.length, 2, "the next read starts a replacement");
worker.reply(4, { value: "late" });
worker.emit("exit", 1);
workers[1].reply(0, { value: { books: [{ id: "fresh" }], warnings: [] } });
assert.deepEqual((await restarted).books, [{ id: "fresh" }], "old worker messages cannot affect the replacement");

const exited = assert.rejects(reader.read(list), /exited \(0\)\. Refresh Tasks/);
workers[1].emit("exit", 0);
await exited;
const warm = reader.read(list);
assert.equal(workers.length, 3);
workers[2].reply(0, { value: { books: [], warnings: [] } });
await warm;
workers[2].failPost = true;
await assert.rejects(reader.read(list), /post failed/);
assert.equal(workers[2].terminated, 1, "a worker that cannot take a message is replaced");

const stopping = assert.rejects(reader.read(list), /closed/);
assert.equal(workers.length, 4);
reader.stop();
await stopping;
assert.equal(workers[3].terminated, 1, "stopping ends the worker and rejects what it owed");
reader.stop();
await assert.rejects(reader.read(list), /closed/);
assert.equal(workers.length, 4, "a stopped reader starts no worker");
assert.ok(workers.every(one => one.terminated === 1));
console.log("ok   task reader: one worker per reader, overlapping replies, failures, crash, exit, bad post, late messages and stop");
