import assert from "node:assert/strict";
import { cardOf, notDone, readyOf } from "./actions.ts";
import type { Session } from "./line.ts";
import type { Parked } from "./parked.ts";
import { relayFixture } from "./fixture-requests.ts";
import { readyBecause } from "../plugins/waiting/detail.ts";

function session(over: Partial<Session> = {}): Session {
  return {
    agent: "claude", pid: 1234, sessionId: "fixture", cwd: "/fixture/tree", name: "tree", worktree: "tree", repo: "passe",
    steps: [], status: "idle", first: false,
    tooFull: false, bucket: "needsYou", detail: "fixture", ...over,
  };
}

assert.equal(notDone("done", { why: "Disconnected", uncertain: true }), "Waiting for the handoff note");
assert.equal(notDone("done", { why: "Refused" }), "The task was not ended");

const card = cardOf(session())!;
assert.deepEqual(card.actions.map((a) => a.act), ["snooze", "schedule"]);
assert.equal(card.title, "tree");
assert.equal(card.meta, "passe · claude · needs you");
assert.equal(card.note, undefined);
assert.equal(card.cwd, "/fixture/tree");
assert.equal(cardOf(session({ named: "the cache" }))!.title, "the cache");
console.log("ok   a session with a pane can be snoozed or scheduled from its card");

const parking = cardOf(session({ parking: true }))!;
assert.equal(parking.note, "Parking — waiting for its note.");
assert.equal(parking.meta, "passe · claude · parking");
assert.deepEqual(parking.actions.map((a) => a.act), []);
const archiving = cardOf(session({ archiving: true }))!;
assert.equal(archiving.note, "Archiving — waiting for its note.");
assert.deepEqual(archiving.actions.map((a) => a.act), []);
const closing = cardOf(session({ archiving: true, closing: true }))!;
assert.equal(closing.note, "Closing — waiting for its note.");
assert.equal(closing.meta, "passe · claude · closing");
assert.deepEqual(closing.actions, []);
console.log("ok   while parking, archiving or closing, no action is offered");

assert.equal(cardOf(session({ bucket: "noWindow" })), undefined);
console.log("ok   a session with no pane gets no card");

const flowing = cardOf(session({ workflow: { name: "feature", phase: "cleanup", status: "running" } }))!;
assert.deepEqual(flowing.actions.map((a) => a.act), ["snooze", "schedule"]);
console.log("ok   a workflow does not change what the card offers");

function record(over: Partial<Parked> = {}): Parked {
  return {
    key: "a", mode: "park", cwd: "/fixture/a", agent: "claude", worktree: "tree-a", repo: "passe", sessionId: "s", pid: 1,
    askedAt: 1, parkedAt: 2, note: "Waiting for CI.", wake: { command: "gh run view 1 --exit-status" }, ...over,
  };
}
const ready = readyOf([
  record({ key: "waiting" }),
  record({ key: "later", worktree: "tree-b", wake: { at: 5 }, readyAt: 300, note: undefined }),
  record({ key: "first", readyAt: 100 }),
  record({ key: "unscheduled", wake: undefined, readyAt: 50 }),
  record({ key: "said", readyAt: 200, wake: { command: "gh run view 2 --exit-status", waitingOn: "the deploy to finish" } }),
  record({ key: "answered", readyAt: 400, wake: { relay: "20261124-120000-which-way" } }),
], one => ({ why: relayFixture.wakeCondition.matches(one.wake) ? relayFixture.wakeCondition.why(one) : readyBecause(one.wake) }));
assert.deepEqual(ready, [
  { key: "first", readyAt: 100, agent: "claude", sessionId: "s", title: "tree-a", meta: "passe · claude", why: "gh run view 1 --exit-status exited 0", note: "Waiting for CI." },
  { key: "said", readyAt: 200, agent: "claude", sessionId: "s", title: "tree-a", meta: "passe · claude", why: "the deploy to finish", note: "Waiting for CI." },
  { key: "later", readyAt: 300, agent: "claude", sessionId: "s", title: "tree-b", meta: "passe · claude", why: "its snooze ended", note: undefined },
  { key: "answered", readyAt: 400, agent: "claude", sessionId: "s", title: "tree-a", meta: "passe · claude", why: "you answered its relay window", note: "Waiting for CI." },
]);
console.log("ok   the wake card lists ready sessions oldest first, says why each is ready, and skips the rest");

console.log("\nall ok");
