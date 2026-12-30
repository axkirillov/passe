import assert from "node:assert/strict";

import { cadence, nineNextMonday, nineTomorrow, parseEvery, parseWhen, rowWait, stalledCheck, waitLine, when } from "./times.ts";

const local = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime();
const monday = local(2026, 10, 5, 14, 31);
const sunday = local(2026, 10, 11, 20, 0);

assert.equal(nineTomorrow(monday), local(2026, 10, 6, 9));
assert.equal(nineTomorrow(local(2026, 10, 31, 23, 59)), local(2026, 11, 1, 9));
console.log("ok   9:00 tomorrow is the next calendar day, across a month end");

assert.equal(nineNextMonday(monday), local(2026, 10, 12, 9));
assert.equal(nineNextMonday(sunday), local(2026, 10, 12, 9));
assert.equal(nineNextMonday(local(2026, 10, 9, 8)), local(2026, 10, 12, 9));
console.log("ok   9:00 next Monday is a week on from a Monday, and the next day from a Sunday");

assert.equal(parseWhen("2027-02-29 12:00", monday), undefined);
assert.equal(parseWhen("2028-02-29 12:00", monday), local(2028, 2, 29, 12));
assert.equal(parseWhen("2027-13-01 12:00", monday), undefined);
assert.equal(parseWhen("2027-03-00 12:00", monday), undefined);
const originalZone = process.env.TZ;
try {
  process.env.TZ = "Europe/Berlin";
  assert.equal(parseWhen("2027-03-28 02:30", monday), undefined);
  assert.equal(parseWhen("sun 02:30", local(2027, 3, 27)), undefined);
} finally {
  if (originalZone === undefined) delete process.env.TZ;
  else process.env.TZ = originalZone;
}
assert.equal(parseWhen("30m", monday), monday + 30 * 60_000);
assert.equal(parseWhen("2h", monday), monday + 2 * 3_600_000);
assert.equal(parseWhen(" 1d ", monday), monday + 86_400_000);
assert.equal(parseWhen("16:00", monday), local(2026, 10, 5, 16));
assert.equal(parseWhen("9:00", monday), local(2026, 10, 6, 9));
assert.equal(parseWhen("2026-10-07 09:00", monday), local(2026, 10, 7, 9));
console.log("ok   a custom time takes spans, a clock time (tomorrow once it has passed) and a full date");

assert.equal(parseWhen("thu 09:00", monday), local(2026, 10, 8, 9));
assert.equal(parseWhen("Thursday 9:00", monday), local(2026, 10, 8, 9));
assert.equal(parseWhen("mon 16:00", monday), local(2026, 10, 5, 16));
assert.equal(parseWhen("mon 09:00", monday), local(2026, 10, 12, 9));
assert.equal(parseWhen("sun 08:00", sunday), local(2026, 10, 18, 8));
console.log("ok   a weekday and a clock time is the next such moment, a week on once today's has passed");

for (const bad of ["", "soon", "25:00", "12:61", "2026-10-01 09:00", "0m", "th 09:00", "thursdays 09:00", "tomorrow 09:00", "thu 24:00"]) {
  assert.equal(parseWhen(bad, monday), undefined, bad);
}
console.log("ok   nonsense, impossible clocks and times already gone are refused");

const now = monday;
assert.equal(waitLine({}, now), "");
assert.equal(waitLine({ wake: { command: "gh pr checks 3586" } }, now), "waits for: gh pr checks 3586 — not checked yet");
assert.equal(waitLine({ wake: { command: "gh pr checks 3586" }, checkedAt: now - 40_000 }, now), "waits for: gh pr checks 3586 — checked 40s ago, not yet");
assert.equal(waitLine({ wake: { command: "gh pr checks 3586" }, readyAt: now }, now), "ready to wake: gh pr checks 3586 exited 0");
const at = local(2026, 10, 6, 9);
assert.equal(waitLine({ wake: { command: "gh pr checks 3586", waitingOn: "CI on the fix to go green" }, checkedAt: now - 40_000 }, now), "waits for: CI on the fix to go green — checked 40s ago, not yet");
assert.equal(waitLine({ wake: { command: "gh pr checks 3586", waitingOn: "CI on the fix to go green" }, readyAt: now }, now), "ready to wake: CI on the fix to go green");
assert.equal(waitLine({ wake: { at } }, now), `wake at ${when(at)}`);
assert.equal(waitLine({ wake: { at }, readyAt: at }, now), `ready to wake: scheduled for ${when(at)}`);
assert.match(when(at), /^Tue 6 Oct 09:00$/);
console.log("ok   the printed list says what a session waits for, when it was last checked, and when it is ready");

const wake = { command: "gh pr checks 3586", waitingOn: "CI on the fix to go green" };
assert.equal(rowWait({}), "");
assert.equal(rowWait({ wake }), "CI on the fix to go green");
assert.equal(rowWait({ wake: { command: "gh pr checks 3586" } }), "gh pr checks 3586");
assert.equal(rowWait({ wake, readyAt: now }), "ready to wake: CI on the fix to go green");
assert.equal(rowWait({ wake: { relay: "20261124-120000-which-way" } }), "");
assert.equal(rowWait({ wake: { at } }), `wake at ${when(at)}`);
assert.equal(rowWait({ wake: { at }, readyAt: at }), `ready to wake: scheduled for ${when(at)}`);
console.log("ok   the row says only what the session waits for");

assert.equal(stalledCheck({ wake, checkedAt: now - 180_000 }, now, 60_000), undefined);
assert.equal(stalledCheck({ wake, checkedAt: now - 300_000 }, now, 60_000), "last checked 5m ago");
assert.equal(stalledCheck({ wake, checkedAt: now - 300_000 }, now, 600_000), undefined, "a slower check interval moves the limit with it");
assert.equal(stalledCheck({ wake, parkedAt: now - 30_000 }, now, 60_000), undefined, "a session just scheduled has not been checked and is not late");
assert.equal(stalledCheck({ wake, parkedAt: now - 300_000 }, now, 60_000), "not checked yet");
assert.equal(stalledCheck({ wake, checkedAt: now - 300_000, readyAt: now - 300_000 }, now, 60_000), undefined, "a ready session is no longer checked");
assert.equal(stalledCheck({ wake: { at }, checkedAt: now - 300_000 }, now, 60_000), undefined, "a snooze has no check");
console.log("ok   a check is stalled once more than three intervals passed without one");

const daily = { ...wake, everyMs: 86_400_000 };
assert.equal(stalledCheck({ wake: daily, checkedAt: now - 300_000 }, now, 60_000), undefined, "a daily check is not late after five minutes");
assert.equal(stalledCheck({ wake: daily, checkedAt: now - 4 * 86_400_000 }, now, 60_000), "last checked 4d ago");
console.log("ok   a wake with its own cadence is stalled by that cadence, not passe's default");

assert.equal(parseEvery("30m"), 30 * 60_000);
assert.equal(parseEvery("2h"), 2 * 3_600_000);
assert.equal(parseEvery(" 1D "), 86_400_000);
for (const wrong of ["0m", "90s", "1h30m", "1.5h", "daily", "", "m", "-1d"]) assert.equal(parseEvery(wrong), undefined, wrong);
console.log("ok   a cadence is a whole number and one unit, m, h or d, and never zero or seconds");

assert.equal(cadence(86_400_000), "daily");
assert.equal(cadence(3_600_000), "hourly");
assert.equal(cadence(2 * 86_400_000), "every 2d");
assert.equal(cadence(6 * 3_600_000), "every 6h");
assert.equal(cadence(90 * 60_000), "every 90m");
assert.equal(waitLine({ wake: daily, checkedAt: now - 3 * 3_600_000 }, now), "waits for: CI on the fix to go green — checked 3h ago, not yet, checks daily");
assert.equal(waitLine({ wake: daily }, now), "waits for: CI on the fix to go green — not checked yet, checks daily");
assert.equal(waitLine({ wake: daily, readyAt: now }, now), "ready to wake: CI on the fix to go green");
assert.equal(rowWait({ wake: daily }), "CI on the fix to go green, checks daily");
assert.equal(rowWait({ wake: { ...wake, everyMs: 30 * 60_000 } }), "CI on the fix to go green, checks every 30m");
console.log("ok   the line names a wake's own cadence, and only while it is still checked");
