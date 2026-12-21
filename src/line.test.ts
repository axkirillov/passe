import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import "./fixture-workflow-host.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { launchedProcess } from "./fixture-records.ts";
import { withWorkflows } from "../plugins/workflows/line-workflows.ts";
import { ceiling, fullCeiling, lineOf as scanLine, menuBarTitle, placeWaits, plainText, tooFull, type Line, type ParkedRow, type Session } from "./line.ts";
import { bundledWaiting } from "./waiting.ts";
import { ask, scheduleOn, settled } from "./parked.ts";
import { hostAddress } from "./session-host.ts";
import { beginLeaving, changeState } from "./session-record.ts";
import type { Run } from "../plugins/workflows/workflow-run.ts";

assert.equal(ceiling, 180_000);
assert.equal(tooFull(undefined), false);
assert.equal(tooFull(0), false);
assert.equal(tooFull(ceiling - 1), false);
assert.equal(tooFull(ceiling), true);
assert.equal(tooFull(ceiling + 1), true);
assert.equal(fullCeiling(150_000), 130_000);
assert.equal(fullCeiling(200_000), 180_000);
assert.equal(fullCeiling(10_000), 1);
assert.equal(tooFull(129_999, fullCeiling(150_000)), false);
assert.equal(tooFull(130_000, fullCeiling(150_000)), true);
console.log("ok   a session reads as full from 180k up (or 20k below a custom handoffLimit), and an unread context is not full");

const lineOf = (sessions: Partial<Session>[]): Line =>
  ({ sessions: sessions as Session[], gone: [], parked: [], scheduled: [], scannedAt: 0 });
const request = { onScreen: false };
assert.equal(menuBarTitle(lineOf([])), "");
assert.equal(menuBarTitle(lineOf([{ bucket: "needsYou", status: "waiting" }])), "");
assert.equal(menuBarTitle(lineOf([{ bucket: "needsYou", request }, { bucket: "needsYou", request }, { bucket: "idle" }])), " 2");
console.log("ok   the menu bar counts open relays, not sessions waiting for a prompt, and shows nothing at zero");

const parked: ParkedRow = { key: "manual", mode: "park", agent: "pi", cwd: "/fixture", worktree: "manual", sessionId: "session", pid: 1, askedAt: 0, parkedAt: 0 };
const byTime: ParkedRow = { ...parked, key: "by-time", sessionId: "timed-session", worktree: "by-time", wake: { at: 60_000 }, readyAt: 60_000 };
const byCondition: ParkedRow = { ...parked, key: "by-condition", sessionId: "another-session", worktree: "by-condition", wake: { command: "check-ci", waitingOn: "CI to pass" } };
const workflow: Run = {
  version: 1, id: "run", round: "/round", log: "/log", name: "release", status: "parked",
  owner: { ...byTime, pid: 2 }, index: 1, completed: ["build"],
  phases: ["build", "review"].map(name => ({ name, agent: "pi", model: "model", effort: "high", instruction: name })),
};
const manual = { ...parked, note: "Check the build output" };
const unrelated = { ...parked, key: "other", sessionId: "other", worktree: "other" };
const manualWorkflow: Run = { ...workflow, id: "manual-run", owner: manual, index: 0, completed: [] };
const placed = (...rows: ParkedRow[]) => placeWaits(rows, bundledWaiting(), 120_000);
const line = withWorkflows({ ...lineOf([]), scannedAt: 120_000, ...placed(manual, unrelated, byCondition, byTime) }, [workflow, manualWorkflow]);
assert.equal(line.scheduled[1]?.workflow?.phase, "review");
assert.equal(line.parked[0]?.workflow?.name, "release");
assert.equal(line.scheduled[1]?.workflowPhase, "release · review");
assert.equal(line.scheduled[0]?.key, byCondition.key);
assert.equal(line.scheduled[0]?.workflowPhase, undefined, "another session in the same worktree has no workflow label");
assert.equal(line.parked[0]?.workflowPhase, "release · build");
assert.deepEqual(line.parked[1], unrelated, "a parked session that does not own the workflow is unchanged");
const text = plainText(line);
assert.match(text, /SCHEDULED — 1 with a wake time\n {2}by-time[^\n]*\n {4}release · review\n {4}ready to wake: scheduled for /);
assert.match(text, /WAITING — 1 with a wake condition\n {2}by-condition[^\n]*\n {4}waits for: CI to pass — not checked yet/);
assert.match(text, /PARKED — 2 to bring back\n {2}manual[^\n]*\n {4}release · build\n {4}> Check the build output\n {2}other[^\n]*$/);
assert.doesNotMatch(plainText({ ...lineOf([]), ...placed(byCondition) }), /SCHEDULED —/);
assert.doesNotMatch(plainText({ ...lineOf([]), ...placed(byTime) }), /WAITING —/);
assert.deepEqual(placed(byTime).waitGroups, [{ id: "scheduled", title: "scheduled" }, { id: "waiting", title: "waiting" }]);
assert.deepEqual(placeWaits([byTime, byCondition], undefined, 120_000), { parked: [byTime, byCondition], scheduled: [] }, "with waiting off, every row with a wake is parked");
console.log("ok   the text line separates time, condition and manual return");

const home = mkdtempSync(join(tmpdir(), "passe-line-parked-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi");
try {
  const { agent, sessionId, pid, worktree } = parked;
  const address = hostAddress(randomUUID(), "box");
  const owner = { agent, sessionId, pid, cwd: home, address };
  const record = launchedProcess(agent, sessionId, pid, home, { machine: "box", pane: address });
  const entry = { cause: "park", by: "window" as const };
  const askedAt = Date.now();
  assert.ok(beginLeaving(record.id, { intent: "park", step: "noted", by: "window", within: 60_000 }, entry, askedAt).ok);
  const request = ask({ agent, sessionId, pid, cwd: home, worktree, mode: "park", recordId: record.id }, askedAt);
  assert.ok(changeState(record.id, "parked", entry).ok);
  assert.ok(settled(request.key));

  const scan = () => scanLine({ processes: { parents: new Map(), args: new Map() }, panes: { live: new Set(), panes: [] }, args: [] });
  const otherRun = { ...manualWorkflow, owner: { ...owner, address: hostAddress(randomUUID(), "box") } };
  const runs = [otherRun, { ...workflow, owner }];
  assert.equal(withWorkflows(scan(), [otherRun]).parked[0].workflow, undefined, "another host run cannot supply the phase");
  assert.equal(withWorkflows(scan(), runs).parked[0].workflow?.phase, "review");
  scheduleOn(request.key, { at: 60_000 });
  assert.equal(withWorkflows(scan(), runs).scheduled[0].workflow?.phase, "review");
} finally {
  rmSync(home, { recursive: true, force: true });
}
