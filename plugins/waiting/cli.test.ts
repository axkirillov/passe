import "../../src/fixture-catalog.ts";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Line, ParkedRow, Session } from "../../src/line.ts";
import type { WaitingSession } from "../../src/waiting-api.ts";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-schedule-others-")));
process.env.RELAY_QUEUE_DIR = join(home, "queue");

const cli = await import("./cli.ts");
const { findIn, waitingApi } = await import("../../src/waiting-host.ts");
const texts = waitingApi();
const { ask, keyOf, read, scheduleOn, settled } = await import("../../src/parked.ts");
const { untilMessageFor, snoozeMessage, scheduleMessageFor } = await import("./messages.ts");
const { when } = await import("./times.ts");

function tree(name: string): string {
  const path = join(home, "development", "worktrees", "passe", name);
  mkdirSync(path, { recursive: true });
  writeFileSync(join(path, ".git"), `gitdir: /somewhere/.git/worktrees/${name}\n`);
  return path;
}

const session = (cwd: string, extra: Partial<Session> = {}): Session =>
  ({ agent: "claude", pid: 4_000, sessionId: `id-${cwd.split("/").pop()}`, cwd, name: "?", repo: "passe", worktree: cwd.split("/").pop()!, status: "idle", address: "passe:@1.%1", first: false, ...extra }) as Session;

function parkedAt(cwd: string, wake?: { at: number }): ParkedRow {
  ask({ mode: "park", cwd, agent: "claude", worktree: cwd.split("/").pop()!, repo: "passe", sessionId: "old", pid: 1 });
  const key = keyOf(cwd);
  settled(key);
  if (wake) scheduleOn(key, wake);
  return read(key)! as ParkedRow;
}

const line = (sessions: Session[], parked: ParkedRow[] = [], scheduled: ParkedRow[] = []): Line => ({ sessions, gone: [], parked, scheduled }) as unknown as Line;

let sent: [string, string][] = [];
const send = async (one: WaitingSession, text: string) => { sent.push([one.worktree, text]); return { ok: true as const }; };

const scheduleOthers = (targets: string[], asked: Parameters<typeof cli.scheduleOthers>[2], seen: Line, later: typeof send) =>
  cli.scheduleOthers(waitingApi({ find: findIn(() => seen) }), targets, asked, later);

const thursday = Date.now() + 3 * 86_400_000;
const feed = tree("feed"), pace = tree("pace"), lull = tree("lull"), nap = tree("nap");

sent = [];
const timed = await scheduleOthers(["feed", "pace"], { at: thursday }, line([session(feed), session(pace)]), send);
assert.deepEqual(timed, [
  { ok: true, note: `feed is writing its handoff, then it sleeps until ${when(thursday)}.` },
  { ok: true, note: `pace is writing its handoff, then it sleeps until ${when(thursday)}.` },
]);
assert.deepEqual(sent, [["feed", snoozeMessage(texts)], ["pace", snoozeMessage(texts)]]);
assert.deepEqual(read(keyOf(feed))?.wake, { at: thursday });
assert.deepEqual(read(keyOf(pace))?.wake, { at: thursday });
assert.notEqual(read(keyOf(feed))?.recordId, read(keyOf(pace))?.recordId, "the same pid in two worktrees does not identify a shared stop step");
console.log("ok   a time given from outside is stored first, and each running session is asked to hand off and stop");

sent = [];
const until = await scheduleOthers(["lull"], { command: "gh pr checks 1", waitingOn: "CI on #1" }, line([session(lull)]), send);
assert.deepEqual(until, [{ ok: true, note: "lull is writing its handoff, then it waits for: CI on #1." }]);
assert.deepEqual(sent, [["lull", untilMessageFor(texts, "CI on #1")]]);
assert.deepEqual(read(keyOf(lull))?.wake, { command: "gh pr checks 1", waitingOn: "CI on #1" });
console.log("ok   a command given from outside is stored, and the session only writes its handoff");


sent = [];
const words = await scheduleOthers(["nap"], { words: "the deploy is done" }, line([session(nap)]), send);
assert.equal(words[0]!.ok, true);
assert.deepEqual(sent, [["nap", scheduleMessageFor(texts, "the deploy is done")]]);
console.log("ok   plain words go to the running session, which writes its own command");

const old = tree("old"), later = tree("later");
const parkedRow = parkedAt(old);
const scheduledRow = parkedAt(later, { at: Date.now() + 86_400_000 });
sent = [];
const rewoken = await scheduleOthers(["old", "later"], { at: thursday }, line([], [parkedRow], [scheduledRow]), send);
assert.deepEqual(rewoken, [{ ok: true, note: `old is snoozed until ${when(thursday)}.` }, { ok: true, note: `later is snoozed until ${when(thursday)}.` }]);
assert.deepEqual([read(keyOf(old))?.wake, read(keyOf(later))?.wake], [{ at: thursday }, { at: thursday }]);
assert.deepEqual(sent, []);
const byCommand = await scheduleOthers(["old"], { command: "true", waitingOn: "nothing" }, line([], [], [read(keyOf(old))! as ParkedRow]), send);
assert.deepEqual(byCommand, [{ ok: true, note: "old is scheduled; it waits for: nothing." }]);
assert.deepEqual(read(keyOf(old))?.wake, { command: "true", waitingOn: "nothing" });
console.log("ok   a parked or scheduled session gets the new wake in place of the old one, without anything sent");

const byDay = await scheduleOthers(["old"], { command: "twg comments PROJ-1", waitingOn: "a comment on PROJ-1", everyMs: 86_400_000 }, line([], [], [read(keyOf(old)) as ParkedRow]), send);
assert.deepEqual(byDay, [{ ok: true, note: "old is scheduled; it waits for: a comment on PROJ-1." }]);
assert.deepEqual(read(keyOf(old))?.wake, { command: "twg comments PROJ-1", waitingOn: "a comment on PROJ-1", everyMs: 86_400_000 });
console.log("ok   a cadence given from outside is stored with the command");

const refused = await scheduleOthers(["later"], { words: "Thursday" }, line([], [], [read(keyOf(later))! as ParkedRow]), send);
assert.deepEqual(refused, [{ ok: false, why: "later is not running, so nothing can turn plain words into a command; give it --at or --until." }]);
console.log("ok   plain words are refused for a session that is not running");

sent = [];
await assert.rejects(() => scheduleOthers(["feed", "nowhere"], { at: thursday }, line([session(feed)]), send), /no running, parked or scheduled session is nowhere; passe sessions lists them\./);
assert.deepEqual(sent, []);
console.log("ok   an unknown name stops the whole command before any session is asked");

const busy = await scheduleOthers(["pace"], { at: thursday }, line([session(pace, { parking: true })]), send);
assert.deepEqual(busy, [{ ok: false, why: "pace is already being parked; nothing was scheduled." }]);
console.log("ok   a session already stopping is left alone and reported");

console.log("\nall ok");
