import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import "./fixture-workflow-host.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { launchedInPane } from "./fixture-records.ts";
import { lineOf } from "./line.ts";
import { withWorkflows } from "../plugins/workflows/line-workflows.ts";
import { adapterFor } from "./multiplexer-plugins.ts";
import { checkRecords, realCheckIo } from "./record-check.ts";
import { hostAddress, type HostState } from "./session-host.ts";
import { finishStep } from "./record-steps.ts";
import { advanceLeaving, beginLeaving, readRecord, type Intent, type Step } from "./session-record.ts";
import type { Run } from "../plugins/workflows/workflow-run.ts";

const home = mkdtempSync(join(tmpdir(), "passe-host-exit-notices-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "session-host");
const host = adapterFor("session-host");
assert.ok(host.kind === "run");
const inspect = host.inspect;
try {
  const exits = new Map<string, HostState>();
  host.inspect = pane => exits.get(pane)!;
  const stopped = (action?: [Intent, Step], phase: "ended" | "launch-error" = "ended") => {
    const pane = hostAddress(randomUUID());
    const record = launchedInPane(pane, home);
    if (action) {
      const [intent, step] = action;
      assert.ok(beginLeaving(record.id, { intent, step, by: "window", within: 60_000 }, { cause: intent, by: "window" }).ok);
    }
    exits.set(pane, phase === "ended" ? { phase, exitCode: 0 } : { phase, reason: "launch failed" });
    return record.id;
  };
  const snapshot = { processes: { parents: new Map(), args: new Map() }, panes: { live: new Set<string>(), panes: [] } };
  const scan = () => lineOf({ ...snapshot, args: [] });
  const gone = () => scan().gone.map(row => row.sessionId).sort();
  const settle = () => checkRecords({ ...snapshot, line: scan() });

  const closed = stopped(["close", "noted"]);
  const scheduled = stopped(["schedule", "noted"]);
  assert.deepEqual(gone(), [], "putting one session in the Bin and scheduling another do not flash Lost on the first scan");
  const unexpected = stopped();
  assert.deepEqual(gone(), [unexpected], "an unplanned exit with code zero is still visible");
  settle();
  assert.deepEqual([readRecord(closed)?.state, readRecord(scheduled)?.state], ["archived", "parked"]);
  assert.deepEqual(gone(), [unexpected], "saved exit notices agree with the first scan");

  stopped(["park", "noted"]);
  stopped(["archive", "noted"]);
  stopped(["close", "closed"]);
  const unconfirmed = stopped(["close", "asked"]);
  const failed = stopped(["schedule", "noted"], "launch-error");
  const visible = [unexpected, unconfirmed, failed].sort();
  assert.deepEqual(gone(), visible, "asking to stop is not a confirmed close, and a launch error is not an expected exit");
  settle();
  assert.deepEqual(gone(), visible);

  const raced = stopped(["schedule", "noted"]);
  const line = scan();
  const beforeParking = readRecord(raced)!;
  finishStep({ agent: beforeParking.agent, sessionId: raced, recordId: raced, pid: 0 }, "parked", "scheduled", {}, line.hostFacts);
  const parked = readRecord(raced)!;
  assert.deepEqual([parked.state, parked.run.expectedExit], ["parked", true]);
  checkRecords({ ...snapshot, line }, Date.now(), { ...realCheckIo, records: () => [beforeParking] });
  assert.deepEqual(readRecord(raced), parked, "a check that read the session before it was parked leaves the parked record alone");
  assert.ok(!gone().includes(raced), "a scheduled session does not show under Lost when a check overlaps its parking");

  const checkedFirst = stopped(["schedule", "noted"]);
  const checkedLine = scan();
  const answer = host.inspect;
  host.inspect = pane => {
    checkRecords({ ...snapshot, line: checkedLine });
    return exits.get(pane)!;
  };
  finishStep({ agent: beforeParking.agent, sessionId: checkedFirst, recordId: checkedFirst, pid: 0 }, "parked", "scheduled");
  host.inspect = answer;
  assert.deepEqual([readRecord(checkedFirst)?.state, readRecord(checkedFirst)?.run.expectedExit], ["parked", true], "parking that overlaps a check keeps the exit expected");

  const closing = stopped(["close", "asked"]);
  const beforeNoted = readRecord(closing)!;
  const seenClosing = scan();
  assert.ok(advanceLeaving(closing, "noted", { cause: "passe archive ran", by: "window" }).ok);
  checkRecords({ ...snapshot, line: seenClosing }, Date.now(), { ...realCheckIo, records: () => [beforeNoted] });
  assert.deepEqual([readRecord(closing)?.state, readRecord(closing)?.run.expectedExit], ["archived", true], "an exit is settled from the step the session has reached, not the one the check read");

  const retried = join(home, "retried-handoff");
  const failedPane = hostAddress(randomUUID());
  const failedHandoff = launchedInPane(failedPane, retried, "codex", { startedAt: 1 });
  exits.set(failedPane, { phase: "launch-error", reason: "Launch interrupted before the worker started" });
  assert.ok(gone().includes(failedHandoff.id), "a failed handoff launch shows under Lost while nothing replaced it");
  const waiting = { status: "blocked", pending: { target: failedPane } } as Run;
  const workflowGone = (runs: Run[]) => withWorkflows(scan(), runs).gone.map(row => row.sessionId);
  assert.ok(!workflowGone([waiting]).includes(failedHandoff.id), "a blocked workflow's pending successor stays in Activity, not Lost");
  assert.ok(workflowGone([{ ...waiting, status: "running" }]).includes(failedHandoff.id), "a successor no blocked workflow waits for stays under Lost");
  const retryPane = hostAddress(randomUUID());
  launchedInPane(retryPane, retried, "codex", { startedAt: 2 });
  exits.set(retryPane, { phase: "ready", ready: true });
  assert.ok(!gone().includes(failedHandoff.id), "a failed handoff launch leaves Lost once a newer launch runs in its worktree");
} finally {
  host.inspect = inspect;
  rmSync(home, { recursive: true, force: true });
}
