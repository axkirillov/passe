import assert from "node:assert/strict";
import { activityStore, activityFadeMs, type ActivityUpdate } from "./activity.ts";

let now = 100;
const store = activityStore(() => now, 2);
const running = (id: string): ActivityUpdate => ({ id, title: "Cleanup", state: "running", target: id, detail: "Reading" });
store.update(running("a"));
now += 1_000;
store.update({ ...running("a"), detail: "Removing" });
store.update(running("b"));
assert.equal(store.recent().length, 2);
assert.equal(store.recent().find(item => item.id === "a")!.startedAt, 100);
assert.equal(store.live().find(item => item.id === "a")!.detail, "Removing");
store.update({ ...running("a"), state: "success" });
store.update({ ...running("b"), state: "attention", detail: "Branch kept" });
now += activityFadeMs;
assert.deepEqual(store.live().map(item => item.id), ["b"]);
assert.equal(store.recent().length, 2);
store.update(running("a"));
assert.equal(store.recent().find(item => item.id === "a")!.state, "success");
store.update(running("c"));
store.dismiss("c");
assert.ok(store.live().some(item => item.id === "c"));
store.clearCompleted();
assert.deepEqual(new Set(store.recent().map(item => item.id)), new Set(["b", "c"]));
store.dismiss("b");
assert.ok(!store.live().some(item => item.id === "b"));
assert.ok(store.recent().some(item => item.id === "b"));
store.clearCompleted();
assert.deepEqual(store.recent().map(item => item.id), ["c"]);
for (let i = 0; i < 5; i++) {
  now++;
  store.update({ id: `done-${i}`, title: "Done", state: "success" });
}
assert.equal(store.recent().filter(item => item.state === "success").length, 2);
assert.ok(store.recent().some(item => item.id === "c"));
console.log("ok activity updates retain identity and start time, successes fade, failures stay, history is bounded and running work cannot be cleared");

{
  let at = 0;
  const offers = activityStore(() => at, 1);
  offers.update({ id: "pi-1.5.0", title: "pi 1.5.0 is available", state: "offer", action: "Update" });
  at += activityFadeMs * 10;
  for (let i = 0; i < 3; i++) offers.update({ id: `done-${i}`, title: "Done", state: "success" });
  assert.ok(offers.live().some(item => item.id === "pi-1.5.0"));
  offers.clearCompleted();
  assert.ok(offers.recent().some(item => item.id === "pi-1.5.0"));
  console.log("ok an offer stays live and survives clearing until it is dismissed");

  offers.dismiss("pi-1.5.0");
  assert.ok(!offers.live().some(item => item.id === "pi-1.5.0"));
  at += 1_000;
  offers.update({ id: "pi-1.5.0", title: "Updating pi", state: "running" });
  const taken = offers.live().find(item => item.id === "pi-1.5.0")!;
  assert.equal(taken.state, "running");
  assert.equal(taken.startedAt, at);
  console.log("ok taking an offer turns its card into running work, even after it was dismissed");
}
