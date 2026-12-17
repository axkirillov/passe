import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Worker } from "node:worker_threads";

import { expoEnder } from "./expo-ender.ts";

class FakeWorker extends EventEmitter {
  messages: { id: number; ending: object }[] = [];
  referenced = true;
  terminated = 0;
  postMessage(message: { id: number; ending: object }) { this.messages.push(message); }
  ref() { this.referenced = true; }
  unref() { this.referenced = false; }
  async terminate() { this.terminated++; return 0; }
  reply(index: number, value: object = {}) { this.emit("message", { id: this.messages[index].id, ...value }); }
}

const workers: FakeWorker[] = [];
const ender = expoEnder("fixture", () => {
  const worker = new FakeWorker();
  workers.push(worker);
  return worker as unknown as Worker;
});

const first = ender.end({ cwd: "/tree/one", address: "expo-one:@1.%1", dir: "/round/one" });
const second = ender.end({ cwd: "/tree/two" });
assert.equal(workers.length, 1, "every ending goes to the same worker");
const [worker] = workers;
assert.deepEqual(worker.messages.map((m) => m.ending), [
  { cwd: "/tree/one", address: "expo-one:@1.%1", dir: "/round/one" },
  { cwd: "/tree/two", address: undefined, dir: undefined },
]);
assert.equal(worker.referenced, true, "the worker keeps passe alive while it has work");
worker.reply(0);
await first;
assert.equal(worker.referenced, true);
worker.reply(1, { error: "git would not remove it" });
await assert.rejects(second, /git would not remove it/);
assert.equal(worker.referenced, false, "an idle worker does not keep passe alive");

const lost = ender.end({ cwd: "/tree/three" });
worker.emit("exit", 1);
await assert.rejects(lost, /exited \(1\)/);
assert.equal(worker.terminated, 1);
const after = ender.end({ cwd: "/tree/four" });
assert.equal(workers.length, 2, "a lost worker is replaced on the next ending");
workers[1].reply(0);
await after;
ender.stop();

const home = mkdtempSync(join(tmpdir(), "passe-expo-ender-"));
process.env.HOME = home;
const round = join(home, "round");
mkdirSync(round);
const real = expoEnder(new URL("./expo-worker.ts", import.meta.url).pathname);
await real.end({ cwd: join(home, "not-a-scratch-tree"), dir: round });
real.stop();
assert.ok(existsSync(join(round, "expo-closed")), "the real worker ends the expo in its own thread and marks it closed");

console.log("ok   expos are ended in a worker thread, one after another, and marked so they are ended once");
