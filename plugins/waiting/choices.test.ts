import assert from "node:assert/strict";
import { decideWakes } from "./choices.ts";
import type { Parked } from "../../src/parked.ts";

const record = (key: string): Parked => ({ key, sessionId: key, agent: "pi", readyAt: 12, mode: "park", cwd: "/fixture", worktree: key, pid: 1, askedAt: 1 });
const available = [record("a"), record("b"), record("new")];
const choices = available.slice(0, 2).map(({ key, sessionId, agent, readyAt }, i) => ({ key, sessionId, agent, readyAt, wake: i === 0 }));
const actions: string[] = [];
const ok = { ok: true as const, note: "done" };
const until = Date.now() + 60_000;
const decide = (input: unknown, at = until) => decideWakes(input, at, available, key => { actions.push(`wake:${key}`); return ok; }, (key, time) => { actions.push(`snooze:${key}:${time}`); return ok; });
assert.equal(decide(choices, 0).ok, false);
assert.equal(decide([choices[0], { ...choices[1], sessionId: "replacement" }]).ok, false);
assert.equal(decide([choices[0], { ...choices[1], readyAt: 13 }]).ok, false);
assert.equal(decide([choices[0], choices[0]]).ok, false);
assert.deepEqual(actions, []);
assert.equal(decide(choices).ok, true);
assert.deepEqual(actions, ["wake:a", `snooze:b:${until}`]);
console.log("ok   a decision covers exactly the shown identities; stale choices and invalid times change nothing");
