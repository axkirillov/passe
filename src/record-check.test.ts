import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "passe-record-check-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi", "tmux");

const { beginLeaving, changeState, createRecord, readJournal, readRecord, recordDir, allRecords } = await import("./session-record.ts");
const { checkRecords: checkWith, realCheckIo, reportWithinMs, stepFinish, whyGone, wentDown, endedUnwatched } = await import("./record-check.ts");
const { lostToBringBack } = await import("./record-rows.ts");
const { doneTarget, endTargetOf } = await import("./done-target.ts");
const { doneFace } = await import("../plugins/done-card/index.ts");
const targetFace = (target: Parameters<typeof endTargetOf>[0]) => doneFace(endTargetOf(target));
const { ask, read: readRequest } = await import("./parked.ts");
const watched = { ...realCheckIo, bootedAt: () => 0, watchingSince: 0 };
const checkRecords = (machine: Machine, now: number) => checkWith(machine, now, watched);
type Machine = import("./record-check.ts").Machine;
type Session = import("./line.ts").Session;

const worktree = mkdtempSync(join(tmpdir(), "passe-record-check-tree-"));
const at = new Date(2026, 10, 24, 16, 0, 0).getTime();
const launched = { cause: "launched", by: "window" as const };

function session(sessionId: string, pid: number, address = "w:1.1"): Session {
  return { agent: "claude", pid, sessionId, cwd: worktree, name: "w", worktree, status: "idle", first: false, steps: [], tooFull: false, bucket: "idle", detail: "", address } as Session;
}

function machine(sessions: Session[], pids: Array<[number, number]>, panes: string[] | undefined): Machine {
  return {
    line: { sessions, gone: [], parked: [], scheduled: [], scannedAt: at },
    processes: { parents: new Map(), args: new Map(pids.map(([pid]) => [pid, "claude"])), startedAt: new Map(pids) },
    panes: { live: panes ? new Set(panes) : undefined, panes: [] },
  };
}

const causes = (id: string) => readJournal(id).map((line) => line.cause);
const report = (id: string, body: object) => writeFileSync(join(recordDir(id), "report.json"), JSON.stringify(body));

const a = createRecord({ origin: "launched", agent: "claude", harnessId: "h-a", reporting: true, run: { worktree, pane: "w:1.1", startedAt: at } }, launched, at);
report(a.id, { pid: 100, harnessId: "h-a", event: "SessionStart", ended: false, at });
checkRecords(machine([session("h-a", 100)], [[100, at]], ["w:1.1"]), at + 1_000);
assert.equal(readRecord(a.id)!.state, "live", "the first report moves a starting record to live");
assert.deepEqual(causes(a.id), ["launched", "reported", "pid found by scan", "process start time noted"], "a session that matches its record only fills in what the launch did not know");

const unrecordedBefore = allRecords().length;
checkRecords(machine([session("h-a", 100)], [[100, at]], ["w:1.1"]), at + 2_000);
assert.equal(allRecords().length, unrecordedBefore, "a recorded session is not recorded again");

checkRecords(machine([session("h-a", 100, "w:1.2")], [[100, at]], ["w:1.2"]), at + 3_000);
assert.ok(causes(a.id).includes("difference appeared: pane-gone"), "a pane tmux no longer lists is a difference");
assert.ok(causes(a.id).includes("difference appeared: scan-differs"), "the scan putting the session in another pane is a difference");
checkRecords(machine([session("h-a", 100, "w:1.2")], [[100, at]], ["w:1.2"]), at + 4_000);
assert.equal(causes(a.id).filter((cause) => cause === "difference appeared: pane-gone").length, 1, "a difference is journaled once while it lasts");

checkRecords(machine([session("h-a", 100)], [[100, at]], undefined), at + 5_000);
assert.ok(causes(a.id).includes("difference ended: scan-differs"), "a difference that goes away is journaled as ended");
assert.ok(!causes(a.id).includes("difference ended: pane-gone"), "when tmux could not be asked, a pane difference is neither found nor ended");

checkRecords({ ...machine([], [], ["w:1.1"]) }, at + 6_000);
assert.equal(readRecord(a.id)!.state, "live", "when ps could not be asked, a process is not taken for gone");

checkRecords(machine([], [[999, at]], ["w:1.1"]), at + 7_000);
assert.equal(readRecord(a.id)!.state, "lost", "a pid no longer running, with nothing in the scan, makes the record lost");
assert.equal(readRecord(a.id)!.reason, "process-gone");

const b = createRecord({ origin: "launched", agent: "claude", harnessId: "h-b", reporting: true, state: "live", run: { worktree, pid: 200, startedAt: at } }, launched, at);
report(b.id, { pid: 200, harnessId: "h-b", event: "SessionEnd", ended: true, reason: "prompt_input_exit", at });
checkRecords(machine([], [[999, at]], ["w:1.1"]), at + 8_000);
assert.equal(readRecord(b.id)!.state, "ended", "a session that reported its end and is gone has ended");
assert.equal(causes(b.id).at(-1), "session ended: prompt_input_exit");

const c = createRecord({ origin: "launched", agent: "claude", harnessId: "h-c", reporting: true, run: { worktree, startedAt: at } }, launched, at);
checkRecords(machine([], [[999, at]], ["w:1.1"]), at + reportWithinMs + 1);
assert.ok(causes(c.id).includes("difference appeared: unreported"), "a launch with no report after a minute is a difference");

const d = createRecord({ origin: "launched", agent: "claude", harnessId: "h-d", state: "live", run: { worktree, pid: 400, processStartedAt: at, startedAt: at } }, launched, at);
checkRecords(machine([], [[400, at + 60_000]], ["w:1.1"]), at + reportWithinMs + 2);
assert.equal(readRecord(d.id)!.state, "lost", "a reused pid with another start time is not the session");

checkRecords(machine([session("h-x", 500)], [[500, at]], ["w:1.1"]), at + 100_000);
const found = allRecords().find((record) => record.harnessId === "h-x");
assert.equal(found?.origin, "found", "a running session with no record gets a found record");
assert.equal(found?.state, "live");
assert.equal(found?.run.pid, 500);
assert.deepEqual(causes(found!.id), ["difference appeared: unrecorded"]);

const beforeOutside = allRecords().length;
checkRecords(machine([{ ...session("h-outside", 550), address: undefined }], [[550, at]], undefined), at + 100_500);
assert.equal(allRecords().length, beforeOutside, "a session in no tmux pane gets no record, so closing it cannot leave it lost");

checkRecords(machine([session("h-a", 600)], [[600, at]], ["w:1.1"]), at + 101_000);
const back = allRecords().filter((record) => record.harnessId === "h-a" && record.origin === "found")[0];
assert.equal(back?.previous, a.id, "a session alive again after its record was lost gets a new record that names the lost one");

const pi = createRecord({ origin: "launched", agent: "pi", reporting: true, run: { worktree, startedAt: at } }, launched, at);
const piSession = { ...session("pi-1", 700), agent: "pi" } as Session;
const counted = allRecords().length;
checkRecords(machine([piSession], [[700, at]], ["w:1.1"]), at + 102_000);
assert.equal(allRecords().length, counted, "a pi session is not taken for unrecorded while a pi launch in its folder waits for its id");
report(pi.id, { pid: 700, harnessId: "pi-1", ended: false, at });
checkRecords(machine([piSession], [[700, at]], ["w:1.1"]), at + 103_000);
assert.equal(readRecord(pi.id)!.harnessId, "pi-1", "the harness id comes from the report when the launch did not know it");
assert.equal(readRecord(pi.id)!.state, "live");

const leaver = (harnessId: string, pid: number, intent: "park" | "archive" | "close" | "handoff", step: "asked" | "noted" | "successor-ready" | "closed", within = 60_000) => {
  const record = createRecord({ origin: "launched", agent: "claude", harnessId, state: "live", run: { worktree, pid, pane: "w:9.9", startedAt: at } }, launched, at);
  assert.equal(beginLeaving(record.id, { intent, step, within, by: "window" }, { cause: `${intent} asked`, by: "window" }, at).ok, true);
  return record;
};

const parking = leaver("h-park", 800, "park", "noted");
checkRecords(machine([], [[800, at]], ["w:1.1"]), at + 20_000);
assert.equal(readRecord(parking.id)!.state, "leaving");
assert.ok(!causes(parking.id).some((cause) => cause.includes("pane-gone") || cause.includes("not-in-scan")), "a leaving session that left the scan and its pane is not a difference");
checkRecords(machine([], [[999, at]], ["w:1.1"]), at + 30_000);
assert.equal(readRecord(parking.id)!.state, "parked", "a parking session whose process went is parked");

const archiving = leaver("h-arch", 801, "archive", "noted");
checkRecords(machine([], [[999, at]], ["w:1.1"]), at + 30_000);
assert.equal(readRecord(archiving.id)!.state, "archived", "an archive noted by passe archive finishes as archived");

const unnoted = leaver("h-arch2", 802, "archive", "asked");
checkRecords(machine([], [[999, at]], ["w:1.1"]), at + 30_000);
assert.equal(readRecord(unnoted.id)!.state, "lost", "an archive that was never noted is lost when the process goes");

const handing = leaver("h-hand", 803, "handoff", "successor-ready");
checkRecords(machine([], [[999, at]], ["w:1.1"]), at + 30_000);
assert.equal(readRecord(handing.id)!.state, "ended", "a handoff with a ready successor ends when the source goes");

const overdue = leaver("h-late", 804, "park", "asked", 10_000);
checkRecords(machine([session("h-late", 804)], [[804, at]], ["w:1.1"]), at + 20_000);
assert.equal(readRecord(overdue.id)!.state, "live", "a step past its deadline puts the session back to live");
assert.ok(causes(overdue.id).some((cause) => cause.startsWith("step-overdue")));
assert.match(readRecord(overdue.id)!.reason!, /park did not finish/);

const hosted = createRecord({ origin: "launched", agent: "pi", state: "live", run: { worktree, pid: 805, pane: "session-host/local/00000000-0000-4000-8000-000000000001", startedAt: at } }, launched, at);
assert.ok(beginLeaving(hosted.id, { intent: "close", within: 10_000, by: "window" }, { cause: "close asked", by: "window" }, at).ok);
const hostScan = machine([], [], undefined);
hostScan.line.hostFacts = { [hosted.id]: { phase: "outcome-unknown" } };
checkRecords(hostScan, at + 20_000);
assert.equal(readRecord(hosted.id)?.state, "leaving");
hostScan.line.hostFacts[hosted.id] = { phase: "ready", pid: 805, ready: true };
checkRecords(hostScan, at + 20_000);
assert.equal(readRecord(hosted.id)?.state, "live", "a live host which never received or acted on Close can be asked again after the deadline");

{
  const local = (n: number, pid: number, state: "starting" | "live" = "live", box?: string) => createRecord({ origin: "launched", agent: "claude", state, harnessId: `h-host-${n}`,
    run: { worktree, pid, ...(box ? { machine: box } : {}), pane: `session-host/${box ? `machine/${box}` : "local"}/00000000-0000-4000-8000-0000000001${n}`, startedAt: at } }, launched, at);
  const gone = local(10, 810), starting = local(11, 811, "starting"), orphaned = local(12, 812), closing = local(13, 813), away = local(14, 814, "live", "box");
  assert.ok(beginLeaving(closing.id, { intent: "archive", step: "noted", within: 60_000, by: "window" }, { cause: "archive asked", by: "window" }, at).ok);
  const all = [gone, starting, orphaned, closing, away];
  const scan = machine([], [[812, at], [999, at]], undefined);
  scan.line.hostFacts = Object.fromEntries(all.map(one => [one.id, { phase: "outcome-unknown" as const }]));
  const states = () => all.map(one => readRecord(one.id)!.state);
  const unchanged = ["live", "starting", "live", "leaving", "live"];
  checkRecords({ ...scan, processes: machine([], [], undefined).processes }, at + 20_000);
  assert.deepEqual(states(), unchanged, "an empty process list proves nothing about a host");
  checkRecords({ ...scan, processes: { ...scan.processes, takenAt: at + 1_000 } }, at + 20_000);
  assert.deepEqual(states(), unchanged, "a process list from the launch itself proves nothing about a host");
  checkRecords(scan, at + 20_000);
  assert.deepEqual(states(), ["lost", "lost", "live", "archived", "live"],
    "a dead local host settles once its agent is gone, but a running agent or another machine stays unconfirmed");
  assert.equal(readRecord(gone.id)!.reason, "process-gone");
  assert.ok(lostToBringBack(allRecords(), new Set()).some(record => record.id === gone.id), "the lost session can be brought back");
}

{
  const pid = 807, harnessId = "interrupted-done", machineName = "box";
  const pane = "session-host/machine/box/00000000-0000-4000-8000-000000000003";
  const record = createRecord({ origin: "launched", agent: "pi", state: "live", harnessId,
    run: { worktree, pid, machine: machineName, pane, startedAt: at } }, launched, at);
  const row: Session = { ...session(harnessId, pid, pane), recordId: record.id, agent: "pi", machine: machineName };
  const button = () => targetFace(doneTarget(harnessId, record.id, [row])).buttons[0]!;
  const scan = machine([row], [], undefined);
  const check = (phase: "ready" | "outcome-unknown", observedPid: number, watchingSince: number) => {
    scan.line.hostFacts = { [record.id]: { phase, pid: observedPid } };
    checkWith(scan, watchingSince + 3_000, { ...watched, records: () => [readRecord(record.id)!], watchingSince });
  };
  const start = (when: number) => assert.ok(beginLeaving(record.id, { intent: "close", by: "window", within: 60_000, fromRun: row }, launched, when).ok);
  start(at + 1_000);
  check("ready", pid, at);
  assert.equal(button().disabled, true, "the window may still be accepting the card");
  check("outcome-unknown", pid, at + 2_000);
  check("ready", pid + 1, at + 2_000);
  assert.equal(button().disabled, true, "an unconfirmed or different child cannot release the close");
  check("ready", pid, at + 2_000);
  assert.equal(button().label, "Done");
  assert.ok(!button().disabled, "the new window can offer Done again without waiting an hour");
  assert.equal(readRecord(record.id)?.leaving, null);
  assert.match(causes(record.id).at(-1)!, /interrupted close/);

  start(at + 6_000);
  const pending = ask({ mode: "archive", binned: true, cwd: worktree, worktree: "w", agent: row.agent,
    sessionId: harnessId, recordId: record.id, pid }, at + 6_000);
  check("ready", pid, at + 7_000);
  assert.equal(button().disabled, true, "an actual close request still waits for the handoff note");
  assert.deepEqual(readRequest(pending.key), pending);
}

{
  const cwd = mkdtempSync(join(tmpdir(), "passe-interrupted-archive-"));
  const row = { ...session("archive-card", 808, "w:8.1"), cwd };
  const record = createRecord({ origin: "launched", state: "live", agent: row.agent, harnessId: row.sessionId,
    run: { worktree: cwd, pid: row.pid, pane: row.address, startedAt: at, processStartedAt: at } }, launched, at);
  row.recordId = record.id;
  const step = { intent: "archive", by: "window", within: 60_000 } as const;
  const first = beginLeaving(record.id, step, launched, at);
  assert.ok(first.ok);
  const scan = machine([row], [[row.pid, at]], [row.address!]);
  const restarted = { ...watched, watchingSince: at + 1_000 };
  checkWith(scan, at + 2_000, { ...restarted, records: () => [readRecord(record.id)!] });
  assert.equal(readRecord(record.id)?.state, "live", "a confirmed pane also recovers an interrupted archive");
  assert.ok(beginLeaving(record.id, step, launched, at + 3_000).ok);
  checkWith(scan, at + 4_000, { ...restarted, records: () => [first.record] });
  assert.equal(readRecord(record.id)?.leaving?.askedAt, at + 3_000, "a stale scan cannot release a newer claim");
}

const guest = createRecord({ origin: "launched", agent: "pi", state: "live", harnessId: "guest-pi", run: { worktree, pid: 806, machine: "box", pane: "session-host/machine/box/00000000-0000-4000-8000-000000000002", startedAt: at } }, launched, at);
const guestBoot = { machineId: "a".repeat(32), bootId: "00000000-0000-4000-8000-000000000001" };
const newBoot = { ...guestBoot, bootId: "00000000-0000-4000-8000-000000000002" };
const observe = (fact: import("./session-host.ts").HostState) => {
  hostScan.line.hostFacts = { [guest.id]: fact };
  checkRecords(hostScan, at + 21_000);
  return readRecord(guest.id)!;
};
assert.equal(observe({ phase: "unknown-run", guestBoot: newBoot }).state, "live", "a legacy run without an observed boot is not replaced");
assert.deepEqual(observe({ phase: "ready", pid: 806, guestBoot }).run.guestBoot, guestBoot);
assert.equal(observe({ phase: "outcome-unknown" }).state, "live", "a disconnect proves nothing");
assert.equal(observe({ phase: "outcome-unknown", guestBoot }).state, "live", "a missing host on the same boot is not a reboot");
assert.equal(observe({ phase: "unknown-run", guestBoot: { ...newBoot, machineId: "b".repeat(32) } }).state, "live", "a different guest is not the original guest rebooting");
assert.ok(beginLeaving(guest.id, { intent: "schedule", within: 60_000, by: "window" }, { cause: "waiting", by: "window" }, at).ok);
assert.equal(observe({ phase: "outcome-unknown", guestBoot: newBoot }).state, "leaving", "a reboot during an intentional transition stays visible");

const step = (intent: "park" | "schedule" | "archive" | "close" | "handoff" | "move" | "restart", at2: "asked" | "noted" | "successor-ready" | "closed") => stepFinish({ intent, step: at2, askedAt: at, deadline: at, by: "window" }).to;
assert.equal(step("schedule", "asked"), "parked");
assert.equal(step("close", "closed"), "ended", "a direct close ends the record");
assert.equal(step("close", "noted"), "archived", "a close noted by passe archive is put in the bin");
assert.equal(step("move", "asked"), "lost");
assert.equal(step("move", "successor-ready"), "ended");
assert.equal(step("restart", "asked"), "lost");

const later = at + 200_000;
const listedAt = (pids: Array<[number, number]>, takenAt: number): Machine => {
  const plain = machine([], pids, ["w:1.1"]);
  return { ...plain, processes: { ...plain.processes, takenAt } };
};
const expo = createRecord({ origin: "launched", agent: "pi", reporting: true, run: { worktree, pid: 900, startedAt: later } }, launched, later);
checkRecords(listedAt([[999, at]], later - 50), later + 300);
assert.equal(readRecord(expo.id)!.state, "starting", "a process list taken before the launch settled does not make the launch lost");
checkRecords(listedAt([[999, at]], later + 6_000), later + 6_100);
assert.equal(readRecord(expo.id)!.state, "lost", "a process list taken after the launch settled still finds a process gone");

const piLaunch = createRecord({ origin: "launched", agent: "pi", harnessId: "pi-uuid", reporting: true, state: "live", run: { worktree, pid: 910, startedAt: later } }, launched, later);
const provisional = { ...session("pi:910", 910), agent: "pi" } as Session;
const beforePi = allRecords().length;
checkRecords(machine([provisional], [[910, later]], ["w:1.1"]), later + 20_000);
assert.equal(allRecords().length, beforePi, "a pi session the scan names by its pid is not recorded a second time");
assert.ok(!causes(piLaunch.id).includes("difference appeared: scan-differs"), "a pid-named pi session does not differ from its record's session id");

const outgoing = session("outgoing", 911);
const source = createRecord({ origin: "launched", state: "live", agent: outgoing.agent, harnessId: outgoing.sessionId,
  run: { worktree, pid: outgoing.pid, pane: outgoing.address, startedAt: later, processStartedAt: later } }, launched, later);
beginLeaving(source.id, { intent: "handoff", step: "successor-ready", by: "window", within: 60_000, detail: { successor: "incoming" } }, launched, later + 4_000);
changeState(source.id, "ended", { cause: "handed off", by: "window" }, {}, later + 5_000);
const ended = readRecord(source.id)!;
const staleScan = machine([outgoing], [[outgoing.pid, later + 35]], [outgoing.address!]);
checkRecords(staleScan, later + 5_100);
checkRecords(machine([], [[999, at]], []), later + 15_100);
const outgoingRecords = () => allRecords().filter(record => record.harnessId === outgoing.sessionId);
assert.deepEqual(outgoingRecords().map(record => record.state), ["ended"], "seeing the outgoing process after a handoff does not create a lost session");

const resumedAt = later + 60_000;
checkRecords(machine([outgoing], [[outgoing.pid, resumedAt]], [outgoing.address!]), resumedAt + 1_000);
checkRecords(machine([], [[999, at]], []), resumedAt + 11_000);
const resumed = outgoingRecords().find(record => record.previous === source.id)!;
const gone = (record: typeof resumed) => lostToBringBack([ended, record], new Set());
assert.deepEqual(gone(resumed), [resumed], "a later process that reused the PID and conversation is still offered for recovery");
const duplicate = { ...resumed, run: { ...resumed.run, processStartedAt: later + 35 } };
assert.deepEqual(gone(duplicate), [], "an existing lost record of the handed-off process is not offered for recovery");
const uncertain = { ...duplicate, run: { ...duplicate.run, processStartedAt: undefined } };
assert.deepEqual(gone(uncertain), [uncertain], "without a process start time the lost record stays recoverable");

const liveRecord = { state: "live", run: { worktree, startedAt: at } } as import("./session-record.ts").SessionRecord;
const endReport = { ended: true, reason: "other", at: at + 1_000 };
assert.equal(whyGone(liveRecord, endReport, at + 5_000, { bootedAt: () => at + 2_000, watchingSince: 0 }).cause, wentDown, "a run that started before the machine last booted went down with it");
assert.equal(whyGone(liveRecord, endReport, at + 5_000, { bootedAt: () => 0, watchingSince: at + 3_000 }).cause, endedUnwatched, "an end reported before passe was watching leaves the session to bring back");
assert.equal(whyGone(liveRecord, endReport, at + 5_000, { bootedAt: () => 0, watchingSince: at }).to, "ended", "an end reported while passe watched ends the record");
assert.equal(whyGone(liveRecord, undefined, at + 5_000, { bootedAt: () => 0, watchingSince: at }).to, "lost");

console.log("record-check: ok");
