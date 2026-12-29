import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "passe-record-steps-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi");

const { advanceLeaving, beginLeaving, changeState, createRecord, readJournal, readRecord, recordDir, recordsThatMayLeave, startRun } = await import("./session-record.ts");
const steps = await import("./record-steps.ts");
type Session = import("./line.ts").Session;

const at = new Date(2026, 10, 25, 10, 0, 0).getTime();
const by = { cause: "test", by: "window" as const };
const fresh = (harnessId: string, pid: number) => createRecord({ origin: "launched", agent: "claude", harnessId, state: "live", run: { worktree: home, pid, startedAt: at } }, by, at);

const parked = fresh("h-1", 1);
assert.equal(beginLeaving(parked.id, { intent: "park", within: 60_000, by: "window" }, by, at).ok, true);
const twice = beginLeaving(parked.id, { intent: "archive", within: 60_000, by: "window" }, by, at + 1);
assert.equal(twice.ok, false, "a second step is refused while one runs");
assert.match((twice as { why: string }).why, /a park is already under way/);
assert.equal(beginLeaving(parked.id, { intent: "park", step: "noted", within: 60_000, by: "window" }, by, at + 2).ok, true, "the same intent may begin again");
assert.equal(readRecord(parked.id)!.leaving!.askedAt, at + 2);
assert.equal(beginLeaving(parked.id, { intent: "park", within: 60_000, by: "window", exclusive: true }, by, at + 3).ok, false, "an exclusive step refuses even the same intent");
assert.equal(beginLeaving(parked.id, { intent: "archive", within: 60_000, by: "window" }, by, at + 120_000).ok, true, "a step past its deadline no longer blocks a new one");
assert.equal(readRecord(parked.id)!.leaving!.intent, "archive");

const moved = fresh("h-2", 2);
beginLeaving(moved.id, { intent: "move", within: 60_000, by: "window" }, by, at);
assert.equal(beginLeaving(moved.id, { intent: "handoff", within: 60_000, by: "command", exclusive: true, continues: ["move"] }, by, at + 1).ok, true, "a handoff continues a move");
assert.equal(readRecord(moved.id)!.leaving!.intent, "move", "the continued step keeps its intent");

const advancing = fresh("h-3", 3);
assert.equal(advanceLeaving(advancing.id, "noted", by, {}, at).ok, false, "a live record has no step to advance");
beginLeaving(advancing.id, { intent: "handoff", within: 60_000, by: "window" }, by, at);
assert.equal(advanceLeaving(advancing.id, "successor-ready", by, { detail: { successor: "s" } }, at + 1).ok, true);
assert.equal(advanceLeaving(advancing.id, "asked", by, {}, at + 2).ok, false, "steps only move forward");
assert.deepEqual(readRecord(advancing.id)!.leaving!.detail, { successor: "s" });

const restarted = fresh("h-4", 4);
writeFileSync(join(recordDir(restarted.id), "report.json"), JSON.stringify({ pid: 4, harnessId: "h-4", ended: false, at }));
beginLeaving(restarted.id, { intent: "restart", step: "closed", within: 60_000, by: "window" }, by, at);
assert.equal(startRun(restarted.id, { worktree: home, startedAt: at + 5 }, by, at + 5).ok, true);
const again = readRecord(restarted.id)!;
assert.equal(again.state, "starting");
assert.equal(again.runs, 2, "a restart adds a run to the same record");
assert.equal(again.run.pid, undefined);
assert.equal(again.leaving, null);
assert.equal(existsSync(join(recordDir(restarted.id), "report.json")), false, "the old run's report is set aside");
assert.equal(existsSync(join(recordDir(restarted.id), "report-run1.json")), true);
assert.equal(startRun(fresh("h-5", 5).id, { worktree: home, startedAt: at }, by, at).ok, false, "a live record cannot start a new run without a step");

function session(sessionId: string, pid: number): Session {
  return { agent: "claude", pid, sessionId, cwd: home, name: "w", worktree: "w", status: "idle", first: false, steps: [], tooFull: false, bucket: "idle", detail: "", address: "w:1.1" } as Session;
}

const unknown = session("h-new", 10);
const begun = steps.beginStep(unknown, "park");
assert.equal(begun.ok, true);
const found = steps.recordOfSession(unknown)!;
assert.equal(found.origin, "found", "a step on a session with no record makes a found record");
assert.equal(found.state, "leaving");
assert.equal(steps.beginStep(unknown, "archive").ok, false);
steps.noteStep(unknown, "park", "passe park ran");
assert.equal(steps.recordOfSession(unknown)!.leaving!.step, "noted");
steps.abandonStep(unknown, "not this one", {}, ["archive"]);
assert.equal(steps.recordOfSession(unknown)!.state, "leaving", "abandoning another intent leaves the step alone");
steps.abandonStep(unknown, "the message was not sent", {}, ["park"]);
assert.equal(steps.recordOfSession(unknown)!.state, "live");
assert.equal(steps.recordOfSession(unknown)!.reason, "the message was not sent");
steps.beginStep(unknown, "park");
steps.finishStep(unknown, "parked", "parked");
assert.equal(readRecord(found.id)!.state, "parked");
assert.equal(steps.recordOfSession(unknown), undefined, "a finished record is no longer the session's current one");
steps.finishStep(unknown, "parked", "parked again");
assert.equal(readJournal(found.id).filter((line) => line.cause === "parked again").length, 0, "finishing twice changes nothing");

const waiting = session("h-wait", 11);
const want = { flag: "--model opus", label: "Opus" };
steps.wantRestart(waiting, want as never);
assert.deepEqual(steps.restartWanted(waiting), want);
const wanted = steps.restartsWanted().find((one) => one.harnessId === "h-wait")!;
steps.restartAnswered(wanted.id, at);
assert.equal(steps.restartsWanted().find((one) => one.harnessId === "h-wait")!.answered, at);
assert.deepEqual(steps.restartsWanted([{ recordId: wanted.id }, {}]).map((one) => one.id), [wanted.id], "rows on the line name the records to read");
assert.deepEqual(steps.restartsWanted([]), [], "records of sessions off the line are not read");
assert.deepEqual(steps.restartWanted({ ...waiting, recordId: wanted.id }), want);
const restartId = steps.restartRecord(waiting, want as never);
assert.equal(restartId, wanted.id, "the restart continues the step it was waiting in");
steps.restartedRun(restartId, waiting, want as never);
assert.equal(readRecord(wanted.id)!.state, "starting");
assert.equal(steps.restartWanted(waiting), undefined, "a restarted session no longer waits to restart");

const { requestRestart, restartAsked } = await import("./restart-request.ts");
const { restartWords } = await import("./rowmenu.ts");
const asking = { label: "Artifacts", message: "Restarted with Artifacts." };
const running = { ...session("h-plugin", 21), model: "claude-opus-5-5", effort: "high" };
assert.deepEqual(restartAsked(running, asking), { flag: "--model claude-opus-5-5 --effort high", label: "Artifacts", with: true, message: asking.message });
const picked = { flag: "--effort max", label: "Max" };
const joined = restartAsked({ ...running, pendingRestart: picked }, asking);
assert.deepEqual(joined, { flag: "--effort max", label: "Max with Artifacts", message: asking.message }, "a pick that is still waiting is kept");
assert.equal(restartWords(joined), "at Max with Artifacts");
assert.equal(restartWords({ label: "Chrome" }), "with Chrome");
assert.equal(requestRestart(running, asking).ok, true);
assert.equal(restartWords(steps.restartWanted(running)!), "with Artifacts");
assert.equal(requestRestart({ ...running, sessionId: "h-paneless", address: undefined }, asking).ok, false);
const parkingNow = session("h-parking", 22);
steps.beginStep(parkingNow, "park");
const refusedRestart = requestRestart(parkingNow, asking);
assert.ok(!refusedRestart.ok && /park is already under way/.test(refusedRestart.why), "a session that is leaving is not restarted");

const left = session("h-left", 12);
const leftRecord = steps.ensureRecord(left);
changeState(leftRecord.id, "live", by, { leftPane: "w:2.2" });
assert.equal(steps.leftPaneOf(left), "w:2.2");

const ending = fresh("h-ending", 13);
const waitingAgain = session("h-wait-again", 14);
steps.wantRestart(waitingAgain, want as never);
const mayLeave = () => recordsThatMayLeave().map((record) => record.harnessId);
assert.ok(mayLeave().includes("h-ending"), "a live record may still leave");
assert.ok(mayLeave().includes("h-wait-again"), "a record waiting to restart is listed");
assert.ok(steps.restartsWanted().some((one) => one.harnessId === "h-wait-again"));
changeState(ending.id, "ended", by);
assert.ok(!mayLeave().includes("h-ending"), "an ended record can never leave again");
assert.ok(!mayLeave().includes(found.harnessId), "nor can a parked one");

const { hostAddress } = await import("./session-host.ts");
const hosted = createRecord({ origin: "launched", agent: "claude", harnessId: "h-hosted", state: "live", run: { worktree: home, startedAt: at, pane: hostAddress(randomUUID()) } }, by, at);
const hostedStop = { recordId: hosted.id, pid: 0 } as Parameters<typeof steps.pendingProcessAlive>[0];
assert.equal(steps.pendingProcessAlive(hostedStop, () => true, { [hosted.id]: { phase: "ended" } }), false, "the tick's host status settles a pending stop without asking the host again");
assert.equal(steps.pendingProcessAlive(hostedStop, () => false, { [hosted.id]: { phase: "outcome-unknown", reason: "passe-linux did not answer" } }), true, "a host that did not answer the tick keeps the stop waiting");
beginLeaving(hosted.id, { intent: "park", within: 60_000, by: "window" }, by, at);
steps.finishStep({ ...session("h-hosted", 0), recordId: hosted.id }, "parked", "ended before park", {}, { [hosted.id]: { phase: "ended", exitCode: 0 } });
assert.equal(readRecord(hosted.id)!.state, "parked");
assert.deepEqual(readRecord(hosted.id)!.run.hostExit, { phase: "ended", exitCode: 0 }, "an ended host status from the tick is recorded as the exit");

console.log("record-steps: ok");
