import assert from "node:assert/strict";
import { workSlice } from "./work-slice.ts";

let clock = 100;
let pauses = 0;
let beats = 0;
const events: string[] = [];
const checkpoint = workSlice(async () => {
  events.push("pause");
  pauses++;
  clock += 50;
}, () => {
  events.push("beat");
  beats++;
}, 8, () => clock);

await checkpoint();
assert.equal(pauses, 1, "the first checkpoint yields before work starts");
assert.deepEqual(events, ["beat", "pause"]);
assert.equal(checkpoint(), undefined, "work within the budget does not allocate a promise");
clock += 7;
await checkpoint();
assert.equal(pauses, 1, "time spent paused does not consume the work budget");
clock++;
await checkpoint();
assert.equal(pauses, 2, "the deadline yields at the budget boundary");
clock += 25;
await checkpoint();
assert.equal(pauses, 3, "slow work yields at the next checkpoint");
assert.equal(beats, pauses, "each yield renews the heartbeat");

const failed = workSlice(async () => { throw new Error("pause failed"); });
await assert.rejects(async () => { await failed(); }, /pause failed/, "pause failures reach the caller");

console.log("ok   work slices yield first, budget active work, and propagate failures");
