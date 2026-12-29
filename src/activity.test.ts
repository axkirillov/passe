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

{
  let at = 0;
  const quiet = activityStore(() => at);
  quiet.update({ id: "end", title: "Ending the task", state: "running", quiet: true });
  assert.deepEqual(quiet.live().map(item => item.id), ["end"]);
  quiet.update({ id: "end", title: "Ending the task", state: "success", detail: "tree is archived.", quiet: true });
  assert.deepEqual(quiet.live(), []);
  assert.deepEqual(quiet.recent().map(item => item.id), ["end"]);
  quiet.update({ id: "failed", title: "The task was not ended", state: "attention", quiet: true });
  assert.deepEqual(quiet.live().map(item => item.id), ["failed"]);
  console.log("ok a quiet success goes straight to Recent, while running work and failures still show live");
}

{
  let at = 0;
  const cards = activityStore(() => at);
  const wake = { id: "wake", title: "It was not woken", state: "attention" as const, action: "Retry" };
  cards.update(wake);
  at = 1_000;
  cards.update({ ...wake, worker: { name: "fix-wake" } });
  assert.deepEqual([cards.recent()[0]!.updatedAt, cards.recent()[0]!.worker?.name], [0, "fix-wake"], "linking a session keeps the time of the failure");
  cards.update(wake);
  assert.deepEqual([cards.recent()[0]!.updatedAt, cards.recent()[0]!.worker], [0, undefined]);
  cards.update({ id: "wake", title: "Retrying wake", state: "running" });
  assert.deepEqual([cards.recent()[0]!.state, cards.recent()[0]!.startedAt], ["running", 1_000]);
  console.log("ok a failure with an action turns into running work when it is taken, and keeps its time when a session is linked");
}
