import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mock } from "node:test";
import { setImmediate as pause } from "node:timers/promises";
import { Worker } from "node:worker_threads";

import "./fixture-catalog.ts";
import type { Line, LineScan } from "./line.ts";
import { lineReader } from "./line-reader.ts";

class FakeWorker extends EventEmitter {
  messages: number[] = [];
  terminated = 0;
  postMessage({ id }: { id: number }) { this.messages.push(id); }
  ref() {}
  unref() {}
  async terminate() { this.terminated++; return 0; }
  reply(index: number, line: Partial<Line>) { this.emit("message", { id: this.messages[index], line }); }
}

const workers: FakeWorker[] = [];
const reader = lineReader("fixture", () => {
  const worker = new FakeWorker();
  workers.push(worker);
  return worker as unknown as Worker;
});
const input: LineScan = { processes: { parents: new Map(), args: new Map() }, panes: { live: undefined, panes: [] }, args: [null] };

const slow = new AbortController();
const first = reader.scan(input, slow.signal);
const second = reader.scan(input);
const dropped = new AbortController();
const third = reader.scan(input, dropped.signal);
await pause();
const worker = workers[0];
assert.equal(worker.messages.length, 1, "one scan runs at a time");
worker.emit("message", { id: worker.messages[0], phase: "host status" });
assert.equal(reader.phase(), "host status");

slow.abort();
await assert.rejects(first, /aborted/);
assert.equal(worker.terminated, 0, "an aborted scan lets the worker finish and keep what it has read");
dropped.abort();
await assert.rejects(third, /aborted/);
worker.reply(0, { scannedAt: 1 });
await pause();
assert.equal(worker.messages.length, 2, "the next scan is sent when the worker is free");
worker.emit("message", { id: worker.messages[0], phase: "session rows" });
assert.equal(reader.phase(), "worker startup", "late progress cannot change the pending scan");
worker.reply(1, { scannedAt: 2 });
assert.equal((await second).scannedAt, 2);
assert.equal(reader.phase(), undefined);
await pause();
assert.equal(worker.messages.length, 2, "a scan aborted while it waited is never sent");
mock.timers.enable({ apis: ["setTimeout"] });
try {
  const cancelled = new AbortController();
  const stuck = reader.scan(input, cancelled.signal);
  const queued = reader.scan(input);
  await pause();
  mock.timers.tick(6_500);
  cancelled.abort();
  await assert.rejects(stuck, /aborted/);
  mock.timers.tick(8_499);
  assert.equal(worker.terminated, 0, "cancelling the refresh leaves the worker time to finish");
  mock.timers.tick(1);
  await pause();
  assert.equal(worker.terminated, 1, "the worker deadline survives cancellation of its caller");
  const replacement = workers[1];
  assert.equal(replacement.messages.length, 1, "the queued scan runs on a replacement");
  worker.reply(2, { scannedAt: 3 });
  worker.emit("exit", 1);
  mock.timers.tick(14_999);
  replacement.reply(0, { scannedAt: 4 });
  assert.equal((await queued).scannedAt, 4, "each scan gets a full deadline from dispatch and ignores late replies");
  mock.timers.tick(15_000);
  assert.equal(replacement.terminated, 0, "a completed scan cancels its deadline");
  const timeout = reader.scan(input);
  await pause();
  mock.timers.tick(15_000);
  await assert.rejects(timeout, /line worker timed out/);
  assert.equal(replacement.terminated, 1);
  const stopping = reader.scan(input);
  await pause();
  reader.stop();
  await assert.rejects(stopping, /stopped/);
  mock.timers.tick(15_000);
  assert.equal(workers[2].terminated, 1);
  await assert.rejects(reader.scan(input), /stopped/);
} finally { mock.timers.reset(); }

const home = mkdtempSync(join(tmpdir(), "passe-line-reader-"));
process.env.HOME = home;
process.env.RELAY_QUEUE_DIR = join(home, "queue");
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi");
const real = lineReader(new URL("./line-worker.ts", import.meta.url).pathname);
const line = await real.scan(input);
assert.deepEqual(line.sessions, [], "the real worker scans in its own thread and sends the line back");

const moving = "5e1f0e2a-0000-4000-8000-0000000000aa";
const sessions = join(home, "sessions");
mkdirSync(sessions, { recursive: true });
writeFileSync(join(sessions, "4242.json"), JSON.stringify({ pid: 4242, sessionId: moving, cwd: "/Users/nobody/worktrees/a-repo/moving", kind: "interactive", status: "busy", statusUpdatedAt: 1 }));
const { beginLeaving, createRecord } = await import("./session-record.ts");
const movingRecord = createRecord({ origin: "launched", agent: "claude", harnessId: moving, state: "live", run: { worktree: "/Users/nobody/worktrees/a-repo/moving", pid: 4242, startedAt: 1 } }, { cause: "fixture", by: "window" });
beginLeaving(movingRecord.id, { intent: "move", within: 60_000, by: "window", detail: { target: { model: "opus", effort: "medium" } } }, { cause: "fixture", by: "window" });
const toOpus: LineScan = {
  processes: { parents: new Map(), args: new Map([[4242, `claude --session-id ${moving}`]]) },
  panes: { live: undefined, panes: [] },
  args: [null],
};
const movingRow = (await real.scan(toOpus)).sessions.find((session) => session.sessionId === moving);
real.stop();
assert.match(movingRow?.detail ?? "", /Opus 5\.5 medium/, "the worker names a model from the window's catalog");

console.log("ok   line scans run one at a time in a worker that survives an abort");
