import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Session } from "./line.ts";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-parking-handoff-")));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi");
const { askToStop: parkAsk } = await import("./parking.ts");
const { askToWait } = await import("../plugins/waiting/messages.ts");
const { waitingApi, waitingSend } = await import("./waiting-host.ts");
const passe = waitingApi();
const askToStop = (session: Session, stop: { how: "park" } | Parameters<typeof askToWait>[2], send: Parameters<typeof parkAsk>[2], lookup?: Parameters<typeof parkAsk>[3]) => stop.how === "park" ? parkAsk(session, stop, send, lookup) : askToWait(passe, session, stop, waitingSend(send), lookup);
const { parkingSources } = await import("./park-cli.ts");
const { read, keyOf } = await import("./parked.ts");
const { advanceLeaving, beginLeaving, changeState, createRecord, readRecord } = await import("./session-record.ts");
const entry = { cause: "test", by: "window" as const };
let pid = 100;
function session(worktree: string, previous?: string, harnessId?: string): Session {
  const cwd = join(home, worktree);
  mkdirSync(cwd, { recursive: true });
  const sessionId = harnessId ?? `session-${pid}`;
  const record = createRecord({ state: "live", origin: "launched", agent: "pi", harnessId: sessionId, previous, run: { worktree: cwd, pid, startedAt: Date.now() } }, entry);
  return { cwd, worktree, name: worktree, sessionId, recordId: record.id, agent: "pi", address: `w:@1.%${pid}`, pid: pid++, status: "idle", bucket: "idle", steps: [], first: false, tooFull: false, detail: "" };
}
function start(source: Session) {
  assert.ok(beginLeaving(source.recordId!, { intent: "handoff", within: 60_000, by: "window", exclusive: true }, entry).ok);
}
function finish(source: Session, target: Session) {
  assert.ok(advanceLeaving(source.recordId!, "successor-ready", entry, { detail: { successor: target.sessionId } }).ok);
  assert.ok(changeState(source.recordId!, "ended", entry).ok);
}
const sent: Session[] = [];
const send = async (s: Session) => { sent.push(s); return { ok: true as const }; };
const noSend = async () => { throw new Error("must not send to an unconfirmed target"); };
const at = Date.now() + 3_600_000;

for (const timing of ["during", "after", "at-claim"]) {
  const source = session(timing);
  const target = session(timing, source.recordId);
  const stranger = session(timing);
  if (timing !== "at-claim") start(source);
  if (timing === "after") finish(source, target);
  sent.length = 0;
  const done = await askToStop(source, { how: "snooze", at }, send, {
    sessions: async () => [stranger, target], missing: timing === "after",
    wait: async () => finish(source, target),
    acceptOriginal: async row => { assert.equal(timing, "at-claim"); start(row); return row; },
  });
  assert.ok(done.ok, JSON.stringify(done));
  assert.deepEqual(sent, [target]);
  assert.equal(read(keyOf(source.cwd))?.sessionId, target.sessionId);
  assert.deepEqual(read(keyOf(source.cwd))?.wake, { at });
  assert.equal(readRecord(source.recordId!)?.state, "ended");
}

const source = session("unconfirmed");
const target = session("unconfirmed", source.recordId);
const unrelated = session("unconfirmed");
start(source);
assert.deepEqual(parkingSources([target, unrelated, source]), [unrelated, source]);
const stuck = await askToStop(source, { how: "park" }, noSend, { within: 0 });
assert.match(stuck.ok ? "" : stuck.why, /still handing off/);
finish(source, target);
for (const rows of [[unrelated], [session("unconfirmed", unrelated.recordId, target.sessionId)], [session("elsewhere", source.recordId, target.sessionId)], [target, session("unconfirmed", source.recordId, target.sessionId)]]) {
  const done = await askToStop(source, { how: "schedule", condition: "CI finishes" }, noSend, { sessions: async () => rows, within: 0 });
  assert.match(done.ok ? "" : done.why, /try again/i);
  assert.equal(read(keyOf(source.cwd)), undefined);
}

const aborted = session("aborted");
start(aborted);
sent.length = 0;
assert.ok((await askToStop(aborted, { how: "until", command: "true", waitingOn: "CI finishes" }, send, {
  wait: async () => { assert.ok(changeState(aborted.recordId!, "live", entry).ok); }, sessions: async () => [aborted],
})).ok);
assert.deepEqual(sent, [aborted]);
assert.deepEqual(read(keyOf(aborted.cwd))?.wake, { command: "true", waitingOn: "CI finishes" });
console.log("ok   parking waits for a confirmed handoff, keeps the wake request and never guesses a successor");
