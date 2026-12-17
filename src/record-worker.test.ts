import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Worker } from "node:worker_threads";
import type { Machine, RecordCheck } from "./record-check.ts";

const home = mkdtempSync(join(tmpdir(), "passe-record-worker-"));
process.env.HOME = home;
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { checkEveryMs, recordChecker, realCheckIo } = await import("./record-check.ts");
const { createRecord, readRecord, recordDir } = await import("./session-record.ts");

class FakeWorker extends EventEmitter {
  requests: { id: number; request: RecordCheck }[] = [];
  terminated = false;
  postMessage(message: { id: number; request: RecordCheck }) { this.requests.push(message); }
  ref() {}
  unref() {}
  async terminate() { this.terminated = true; return 0; }
  finish() { this.emit("message", { id: this.requests.at(-1)!.id, value: null }); }
}

const now = Date.now();
const machine: Machine = {
  line: { sessions: [], gone: [], scheduled: [], parked: [], scannedAt: now },
  processes: { parents: new Map(), args: new Map([[42, "fixture"]]) },
  panes: { live: undefined, panes: [] },
};
const worker = new FakeWorker();
const checker = recordChecker("fixture", () => worker as unknown as Worker);
const first = checker.check(machine, now);
const { snapshot, watchingSince } = worker.requests[0].request;
assert.equal(watchingSince, realCheckIo.watchingSince);
assert.deepEqual(snapshot.processes.pids, new Set([42]));
assert.ok(!("args" in snapshot.processes) && !("parked" in snapshot.line));
worker.finish();
await first;
await checker.check(machine, now + checkEveryMs - 1);
assert.equal(worker.requests.length, 1);
const second = checker.check(machine, now + checkEveryMs);
await checker.check(machine, now + 2 * checkEveryMs);
assert.equal(worker.requests.length, 2, "a slow record check never queues another snapshot");
checker.stop();
assert.equal(worker.terminated, false, "stopping lets a record write finish");
worker.finish();
await second;
assert.equal(worker.terminated, true);

const record = createRecord({ origin: "launched", agent: "claude", harnessId: "fixture", reporting: true,
  run: { worktree: home, startedAt: now } }, { cause: "launched", by: "window" }, now);
writeFileSync(join(recordDir(record.id), "report.json"), JSON.stringify({ pid: 42, harnessId: "fixture", event: "SessionStart", ended: false, at: now }));
const real = recordChecker(new URL("./record-worker.ts", import.meta.url).pathname);
try {
  await real.check(machine);
  assert.equal(readRecord(record.id)?.state, "live", "the record worker applies the session report");
} finally { real.stop(); }
console.log("ok   record checks serialize independently of Line worker restarts");
