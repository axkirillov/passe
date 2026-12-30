import "../../src/fixture-catalog.ts";
import { installMachineFixture, machineFolders, placesUnder } from "../../src/fixture-machines.ts";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Session } from "../../src/line.ts";
import type { Opened, OpenRequest } from "../../src/lifecycle.ts";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-scheduling-")));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { installRequests, relayFixture } = await import("../../src/fixture-requests.ts");
installRequests(process.env.RELAY_QUEUE_DIR);
const waitHost = await import("../../src/waiting.ts");
waitHost.useWakeConditions([relayFixture.wakeCondition]);

const { parkCaller, settleParking, wakeAsParked: wake, wakeMessage } = await import("../../src/parking.ts");
const { askToWait, scheduleMessageFor, snoozeMessage } = await import("./messages.ts");
const cli = await import("./cli.ts");
const nudges = relayFixture;
const { relayParkMessage } = relayFixture;
const { relayParkDelay } = nudges;
const { rowWait } = await import("./times.ts");
const checks = await import("./checks.ts");
const { conditionArgv, runCondition, waitingApi, waitingSend } = await import("../../src/waiting-host.ts");
const { keyOf, notePath, parked, read, scheduleOn, scheduled, unschedule } = await import("../../src/parked.ts");
const passe = waitingApi();
const askToStop = (one: Session, ask: Parameters<typeof askToWait>[2], later: typeof sendLater) => askToWait(passe, one, ask, waitingSend(later));
const scheduleCaller = (one: Session, command: string, waitingOn: string, note: string, everyMs?: number) => cli.scheduleCaller(passe, one, command, waitingOn, note, everyMs, passe.pending.askedOf(one));
const parkOnUnansweredRelay = (one: Session, asked: Set<string>, later: typeof sendLater) => nudges.parkOnUnansweredRelay(passe, one, asked, waitingSend(later));
const checkSchedules = (run: Parameters<typeof checks.checkSchedules>[1]) => waitHost.waiting()!.check(run);
const snooze = (key: string, at: number) => checks.snooze(passe, key, at);
const ready = () => checks.ready(scheduled());
const { parkedPick } = await import("../../src/rowmenu.ts");
const { pickFlags } = await import("../../src/models.ts");

function tree(name: string): string {
  const path = join(home, "development", "worktrees", "passe", name);
  mkdirSync(path, { recursive: true });
  writeFileSync(join(path, ".git"), `gitdir: /somewhere/.git/worktrees/${name}\n`);
  return path;
}

const session = (cwd: string, sessionId: string, extra: Partial<Session> = {}): Session =>
  ({
    agent: "claude",
    pid: 4_000,
    sessionId,
    cwd,
    name: "?",
    repo: "passe",
    worktree: cwd.split("/").pop()!,
    status: "idle",
    address: "passe:@1.%1",
    first: false,
    steps: [],
    tooFull: false,
    bucket: "idle",
    detail: "turn ended, nothing running",
    model: "claude-opus-5-5",
    effort: "high",
    ...extra,
  }) as Session;

const sent: string[] = [];
const send = (_session: Session, text: string) => {
  sent.push(text);
  return { ok: true as const };
};
const sendLater = async (session: Session, text: string) => send(session, text);
const closed: string[] = [];
const close = (s: Session) => {
  closed.push(s.sessionId);
  return { ok: true as const };
};

try {
  const message = scheduleMessageFor(passe, "CI on the fix to go green");
  assert.doesNotMatch(message, /\n/);
  assert.match(message, /"CI on the fix to go green"/);
  assert.match(message, /passe schedule '<command>' --waiting-on '<the user's words>' --message <file\.md>/);
  assert.doesNotMatch(snoozeMessage(passe), /\n/);
  assert.match(snoozeMessage(passe), /passe park --message <file\.md>/);
  for (const text of [message, snoozeMessage(passe), relayParkMessage(passe)]) assert.doesNotMatch(text, /\blog\b/, "without a log plugin nothing mentions a log");
  console.log("ok   the schedule message is one line that carries the user's condition, and snooze asks for a plain park");

  const ci = tree("proj-6167-billing-fix");
  const key = keyOf(ci);
  const live = session(ci, "sid-ci");
  assert.equal((await askToStop(live, { how: "schedule", condition: "  " }, sendLater)).ok, false, "a schedule needs a condition");
  assert.equal(sent.length, 0);
  assert.equal((await askToStop(live, { how: "schedule", condition: "CI on the fix to go green" }, sendLater)).ok, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0], scheduleMessageFor(passe, "CI on the fix to go green"));
  assert.deepEqual(read(key)?.waitRequest, { condition: "CI on the fix to go green" });
  assert.equal(read(key)?.scheduling, true);
  assert.equal(read(key)?.wake, undefined);

  assert.deepEqual(await settleParking({ sessions: [live], close }), []);
  assert.equal(read(key)?.parkedAt, undefined);
  assert.deepEqual(closed, []);
  console.log("ok   until passe schedule runs, the pane stays open");

  assert.match(JSON.stringify(scheduleCaller(live, "gh pr checks 3586", "CI on the fix to go green", "  \n")), /empty/);
  assert.equal(read(key)?.wake, undefined);
  assert.match(JSON.stringify(scheduleCaller(live, "gh pr checks 3586", "  ", "CI is running on the fix.\n")), /--waiting-on/);
  assert.equal(read(key)?.wake, undefined);
  const saved = scheduleCaller(live, "gh pr checks 3586", "CI on the fix to go green", "CI is running on the fix. When it is green, merge.\n");
  assert.equal(saved.ok, true, saved.ok ? "" : saved.why);
  assert.match(saved.ok ? saved.note : "", /waits for: CI on the fix to go green/);
  assert.deepEqual(read(key)?.wake, { command: "gh pr checks 3586", waitingOn: "CI on the fix to go green" });
  assert.equal(typeof read(key)?.notedAt, "number");
  assert.equal(readFileSync(notePath(key), "utf8"), "CI is running on the fix. When it is green, merge.\n");
  const settled = await settleParking({ sessions: [live], close });
  assert.deepEqual(settled, [{ ok: true, note: "proj-6167-billing-fix is scheduled." }]);
  assert.deepEqual(closed, ["sid-ci"]);
  assert.deepEqual(scheduled().map((one) => one.key), [key]);
  assert.deepEqual(parked().map((one) => one.key), []);
  console.log("ok   note and condition both written: the pane closes and the row is scheduled, not parked");

  const runs: string[] = [];
  let answer = false;
  const run = async (command: string, cwd: string) => {
    runs.push(`${command} @ ${cwd}`);
    return answer;
  };
  const t0 = Date.now();
  assert.deepEqual(await checkSchedules({ now: t0, everyMs: 60_000, timeoutMs: 30_000, run }), []);
  assert.deepEqual(runs, [`gh pr checks 3586 @ ${ci}`]);
  assert.equal(typeof read(key)?.checkedAt, "number");
  assert.equal(read(key)?.readyAt, undefined);
  assert.deepEqual(await checkSchedules({ now: t0 + 1_000, everyMs: 60_000, timeoutMs: 30_000, run }), []);
  assert.equal(runs.length, 1);
  console.log("ok   a failing command stamps the check, and is not run again before the interval");

  const { lockFolder } = await import("../../src/folder-lock.ts");
  const { parkedDir } = await import("../../src/paths.ts");
  const beforeCheck = read(key);
  const busy = new Set<string>();
  const release = lockFolder(parkedDir(), `${key}.change.lock`, "a parking record change");
  try {
    for (const result of [true, false]) {
      assert.deepEqual(await checkSchedules({ now: Date.now() + 60_000, everyMs: 60_000, timeoutMs: 30_000, busy, run: async () => result }), []);
      assert.deepEqual(read(key), beforeCheck);
      assert.equal(busy.size, 0);
    }
    assert.throws(() => unschedule(key), /already running/);
  } finally { release(); }

  answer = true;
  const woke = await checkSchedules({ busy, now: Date.now() + 60_000, everyMs: 60_000, timeoutMs: 30_000, run });
  assert.deepEqual(woke.map((one) => one.key), [key]);
  assert.equal(runs.length, 2);
  assert.deepEqual(ready().map((one) => one.key), [key]);
  assert.deepEqual(await checkSchedules({ now: Date.now() + 600_000, everyMs: 60_000, timeoutMs: 30_000, run }), []);
  assert.equal(runs.length, 2);
  console.log("ok   a command that exits 0 makes the session ready, and checking stops");

  const at = Date.now() + 3_600_000;
  assert.equal(snooze(key, at).ok, true);
  assert.deepEqual(read(key)?.wake, { at });
  assert.equal(read(key)?.readyAt, undefined);
  assert.deepEqual(ready(), []);
  assert.deepEqual(await checkSchedules({ now: at - 1, everyMs: 60_000, timeoutMs: 30_000, run }), []);
  assert.deepEqual((await checkSchedules({ now: at, everyMs: 60_000, timeoutMs: 30_000, run })).map((one) => one.key), [key]);
  assert.equal(runs.length, 2);
  console.log("ok   a snooze replaces the command with a time, and the time alone makes it ready again");

  answer = false;
  scheduleOn(key, { command: "twg comments PROJ-1", waitingOn: "a comment on PROJ-1", everyMs: 86_400_000 });
  assert.deepEqual(read(key)?.wake, { command: "twg comments PROJ-1", waitingOn: "a comment on PROJ-1", everyMs: 86_400_000 });
  const daily = Date.now();
  await checkSchedules({ now: daily, everyMs: 60_000, timeoutMs: 30_000, run });
  assert.equal(runs.length, 3, "the first check of a daily wake runs at once");
  const checkedAt = read(key)!.checkedAt!;
  await checkSchedules({ now: checkedAt + 3_600_000, everyMs: 60_000, timeoutMs: 30_000, run });
  assert.equal(runs.length, 3, "an hour later the daily wake is not checked again");
  answer = true;
  const dayLater = await checkSchedules({ now: checkedAt + 86_400_000, everyMs: 60_000, timeoutMs: 30_000, run });
  assert.equal(runs.length, 4);
  assert.deepEqual(dayLater.map((one) => one.key), [key]);
  assert.equal(snooze(key, at).ok, true);
  console.log("ok   a wake with its own cadence runs at once, then once per its interval, not passe's");

  const launched: OpenRequest[] = [];
  const launch = async (request: OpenRequest): Promise<Opened> => {
    launched.push(request);
    return { ok: true, session: session(request.cwd, "fresh"), reused: false };
  };
  const woken = await wake(read(key)!, launch);
  assert.equal(woken.ok, true, woken.ok ? "" : woken.why);
  assert.equal(launched.length, 1);
  assert.equal(launched[0]!.cwd, ci);
  assert.deepEqual(launched[0]!.flags, pickFlags(parkedPick({ agent: "claude", model: "claude-opus-5-5", effort: "high" })));
  assert.match(launched[0]!.message!, /snoozed until/);
  assert.equal(read(key), undefined);
  assert.equal(existsSync(notePath(key)), true);
  console.log("ok   waking opens a new session on the model it was scheduled on, and leaves the note");

  const told = tree("told-it-myself");
  const toldKey = keyOf(told);
  const unasked = session(told, "sid-told");
  const self = scheduleCaller(unasked, "test -f deployed", "the deploy to finish", "Wait for the deploy.\n");
  assert.equal(self.ok, true, self.ok ? "" : self.why);
  assert.equal(read(toldKey)?.scheduling, true);
  assert.deepEqual(read(toldKey)?.wake, { command: "test -f deployed", waitingOn: "the deploy to finish" });
  assert.equal(read(toldKey)?.sessionId, "sid-told");
  assert.deepEqual(await settleParking({ sessions: [unasked], close }), [{ ok: true, note: "told-it-myself is scheduled." }]);
  console.log("ok   a session told in its own words schedules itself without the menu");

  const lost = tree("ended-early");
  const lostKey = keyOf(lost);
  assert.equal((await askToStop(session(lost, "sid-lost", { pid: 999_999 }), { how: "schedule", condition: "anything" }, sendLater)).ok, true);
  const ended = await settleParking({ sessions: [], close, alive: () => false });
  assert.deepEqual(ended, [{ ok: true, note: "ended-early ended before it ran passe park; it is parked without a handoff." }]);
  assert.deepEqual(parked().map((one) => one.key), [lostKey]);
  console.log("ok   a session that ends before passe schedule runs is parked, not lost");

  const worded = tree("worded");
  const wordedKey = keyOf(worded);
  const wordedLive = session(worded, "sid-worded");
  assert.equal((await askToStop(wordedLive, { how: "schedule", condition: "PR 412 merged" }, sendLater)).ok, true);
  assert.equal(scheduleCaller(wordedLive, "gh pr view 412 --json state -q .state | grep -q MERGED", "the PR to land", "Wait for the merge.\n").ok, true);
  assert.deepEqual(read(wordedKey)?.wake, { command: "gh pr view 412 --json state -q .state | grep -q MERGED", waitingOn: "PR 412 merged" });
  await settleParking({ sessions: [wordedLive], close });
  console.log("ok   a schedule asked with the user's condition keeps the user's words on the line");

  const sleepy = tree("sleepy");
  const sleepyKey = keyOf(sleepy);
  const sleepyLive = session(sleepy, "sid-sleepy");
  const until = Date.now() + 7_200_000;
  sent.length = 0;
  const asked = await askToStop(sleepyLive, { how: "snooze", at: until }, sendLater);
  assert.equal(asked.ok, true);
  assert.match(asked.ok ? asked.note : "", /sleeps until/);
  assert.deepEqual(sent, [snoozeMessage(passe)]);
  assert.deepEqual(read(sleepyKey)?.wake, { at: until });
  assert.equal(read(sleepyKey)?.scheduling, true);
  assert.deepEqual(scheduled().map((one) => one.key).includes(sleepyKey), false, "not on the line as scheduled until it has parked");
  const parkedNow = parkCaller(sleepyLive, "Pick it up after lunch.\n");
  assert.match(parkedNow.ok ? parkedNow.note : "", /snoozed until/);
  assert.deepEqual(await settleParking({ sessions: [sleepyLive], close }), [{ ok: true, note: "sleepy is scheduled." }]);
  assert.deepEqual(read(sleepyKey)?.wake, { at: until });
  assert.equal(scheduled().some((one) => one.key === sleepyKey), true);
  console.log("ok   snoozing a running session parks it with the chosen time as its wake");

  const asking = tree("asking-the-user");
  const askingKey = keyOf(asking);
  const roundId = "20261124-120000-which-way";
  const roundDir = join(home, roundId);
  mkdirSync(roundDir, { recursive: true });
  writeFileSync(join(roundDir, "meta.json"), JSON.stringify({ id: roundId }));
  writeFileSync(join(roundDir, "sent.md"), "Which way?\n");
  const relayHeld = session(asking, "sid-asking", {
    request: { onScreen: false, round: roundId, document: "which-way" },
    statusUpdatedAt: Date.now() - relayParkDelay({} as Parameters<typeof relayParkDelay>[0]),
  });
  sent.length = 0;
  const askedToPark = new Set<string>();
  assert.equal(await parkOnUnansweredRelay(relayHeld, askedToPark, sendLater), true);
  assert.deepEqual(sent, [relayParkMessage(passe)]);
  assert.deepEqual(read(askingKey)?.wake, { relay: roundId, document: "which-way" });
  assert.equal(read(askingKey)?.scheduling, true);
  assert.equal(await parkOnUnansweredRelay(relayHeld, askedToPark, sendLater), false, "one round is asked once");
  assert.equal(sent.length, 1);
  const parkedOnRelay = parkCaller(relayHeld, "Asked which way. Left: refactor first. Right: ship as is.\n");
  assert.match(parkedOnRelay.ok ? parkedOnRelay.note : "", /relay window stays open/);
  assert.deepEqual(await settleParking({ sessions: [relayHeld], close }), [{ ok: true, note: "asking-the-user is scheduled." }]);
  assert.equal(closed.at(-1), "sid-asking");
  assert.equal(waitHost.waiting()!.rowText(read(askingKey)!), "waits for your answer in the relay window which-way");
  console.log("ok   a session idle on its request for half the cache life is asked to park, and its wake is the round");

  const only = (key: string) => scheduled().filter((one) => one.key === key);
  const timesRun = runs.length;
  assert.deepEqual(await checkSchedules({ now: Date.now(), everyMs: 60_000, timeoutMs: 30_000, run, records: only(askingKey) }), []);
  assert.equal(read(askingKey)?.readyAt, undefined);
  writeFileSync(join(roundDir, "meta.json"), JSON.stringify({ id: roundId, accepted: new Date().toISOString() }));
  writeFileSync(join(roundDir, "accepted.md"), "Which way?\n\nRight.\n");
  writeFileSync(join(roundDir, "diff.patch"), "+Right.\n");
  const answered = await checkSchedules({ now: Date.now(), everyMs: 60_000, timeoutMs: 30_000, run, records: only(askingKey) });
  assert.deepEqual(answered.map((one) => one.key), [askingKey]);
  assert.equal(runs.length, timesRun, "a relay wake runs no command");
  assert.match(waitHost.waiting()!.rowText(read(askingKey)!), /^ready to wake: you answered the relay window which-way$/);
  const relayWake = wakeMessage(read(askingKey)!);
  assert.match(relayWake, /waited for the user's answer in the relay window which-way/);
  assert.match(relayWake, /\+Right\./);
  assert.match(relayWake, new RegExp(`${roundDir}/diff\\.patch`));
  writeFileSync(join(roundDir, "accepted.md"), "Which way?\n");
  assert.match(wakeMessage(read(askingKey)!), /accepted the document unchanged/);
  console.log("ok   an answer makes the relay wake ready, and the wake message carries the user's edits");

  const unanswered = tree("closed-unanswered");
  const unansweredKey = keyOf(unanswered);
  const closedRound = "20261124-130000-never-answered";
  mkdirSync(join(home, closedRound), { recursive: true });
  writeFileSync(join(home, closedRound, "meta.json"), JSON.stringify({ id: closedRound, abandoned: new Date().toISOString() }));
  const leftOpen = session(unanswered, "sid-unanswered", { request: { onScreen: false, round: closedRound }, statusUpdatedAt: 0 });
  assert.equal(await parkOnUnansweredRelay(leftOpen, new Set(), sendLater), true);
  assert.equal(parkCaller(leftOpen, "Asked something.\n").ok, true);
  await settleParking({ sessions: [leftOpen], close });
  assert.deepEqual(await checkSchedules({ now: Date.now(), everyMs: 60_000, timeoutMs: 30_000, run, records: only(unansweredKey) }), []);
  assert.equal(read(unansweredKey)?.wake, undefined);
  assert.equal(typeof read(unansweredKey)?.parkedAt, "number");
  assert.equal(parked().some((one) => one.key === unansweredKey), true);
  console.log("ok   a relay window closed without a reply drops the wake and leaves the session parked");

  const previousWake = read(wordedKey)!.wake!;
  const originalSchedule = read(wordedKey)!;
  for (const result of [true, false]) {
    const late = await checkSchedules({ now: Date.now(), everyMs: 60_000, timeoutMs: 30_000, records: only(wordedKey), run: async () => {
      scheduleOn(wordedKey, { at: Date.now() + 60_000 });
      return result;
    } });
    assert.deepEqual(late, []);
    assert.equal(read(wordedKey)?.checkedAt, undefined);
    assert.equal(read(wordedKey)?.readyAt, undefined);
    scheduleOn(wordedKey, previousWake);
  }
  assert.equal(passe.pending.checked(wordedKey, Date.now(), true, originalSchedule), undefined);
  assert.equal(read(wordedKey)?.readyAt, undefined);
  const checking = checkSchedules({ now: Date.now(), everyMs: 60_000, timeoutMs: 30_000, records: only(wordedKey), run: async () => {
    unschedule(wordedKey);
    return true;
  } });
  assert.deepEqual(await checking, [], "a check finishing after Park cannot make the session ready");
  assert.equal(read(wordedKey)?.checkedAt, undefined);
  assert.equal(read(wordedKey)?.waitRequest, undefined);
  assert.equal(only(wordedKey).length, 0);
  assert.ok(parked().some(one => one.key === wordedKey));
  assert.equal(readFileSync(notePath(wordedKey), "utf8"), "Wait for the merge.\n");

  assert.equal(await runCondition("exit 0", ci, 5_000), true);
  assert.equal(await runCondition("exit 3", ci, 5_000), false);
  assert.equal(await runCondition(`test "$PWD" = "${ci}"`, ci, 5_000), true);
  const started = Date.now();
  assert.equal(await runCondition("sleep 5", ci, 200), false);
  assert.ok(Date.now() - started < 2_000, "a command over its time limit is killed, not waited for");
  console.log("ok   a condition runs under zsh in the worktree, and one over its time limit is not yet");

  const view = join(home, "OrbStack");
  const fakeRun = join(home, "fake-run");
  writeFileSync(fakeRun, `#!/bin/zsh\nprint -r -- "$*" > ${join(home, "run-argv")}\nshift 5\nexec "$@"\n`, { mode: 0o755 });
  const settings = installMachineFixture(join(home, "task"));
  writeFileSync(settings, JSON.stringify({ local: placesUnder(home), machines: { "passe-linux": { ...machineFolders, run: [fakeRun], files: join(view, "passe-linux") } } }));
  const machineTree = join(view, "passe-linux", "home", "me", "worktrees", "repo", "tree");
  assert.deepEqual(conditionArgv("tmux has-session -t run", machineTree), [fakeRun, ["sh", "-c", 'cd "$1" && shift && exec "$@"', "sh", "/home/me/worktrees/repo/tree", "zsh", "-c", "tmux has-session -t run"], undefined]);
  assert.deepEqual(conditionArgv("exit 0", ci), ["zsh", ["-c", "exit 0"], ci]);
  assert.equal(await runCondition("exit 3", machineTree, 5_000), false);
  assert.equal(await runCondition("exit 0", machineTree, 5_000), true);
  assert.equal(readFileSync(join(home, "run-argv"), "utf8"), 'sh -c cd "$1" && shift && exec "$@" sh /home/me/worktrees/repo/tree zsh -c exit 0\n');
  rmSync(settings);
  console.log("ok   a condition for a worktree on a machine runs there, where its sessions and files are");
} catch (e) {
  console.error(e);
  process.exit(1);
}
