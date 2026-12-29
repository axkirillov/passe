import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "passe-waiting-asks-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { writeAsk } = await import("./ask.ts");
const { closeCard, enterCard } = await import("./cards.ts");
const { startQueue, queueCard, stopQueue } = await import("./card-queue.ts");
const { userQueue } = await import("./user-queue.ts");
const { askWatches, revealAsk, waitingAsks } = await import("./waiting-asks.ts");

const now = Date.now();
function request(kind: string, sessionId: string, at: number, data?: unknown) {
  const file = writeAsk(kind, { sessionId }, "Ready?", new Date(), data);
  enterCard(file, "http://127.0.0.1:8000", sessionId, sessionId, process.pid, at);
  return file;
}

const first = request("review", "one", now - 20, { command: "ship" });
const second = request("review", "two", now - 10);
request("other", "three", now - 5);

const open = await waitingAsks("review");
assert.deepEqual(open, {
  queueing: false,
  asks: [
    { file: first, sessionId: "one", at: now - 20, hidden: false, data: { command: "ship" } },
    { file: second, sessionId: "two", at: now - 10, hidden: false, data: undefined },
  ],
});

const seen: number[] = [];
const watches = askWatches();
const stop = watches.watch("review", waiting => { seen.push(waiting.asks.filter(ask => ask.hidden).length); });
await watches.refresh();
await watches.refresh();
assert.deepEqual(seen, [0], "an unchanged list is not sent again");

startQueue("review");
await watches.refresh();
assert.deepEqual(seen, [0, 2]);
assert.equal((await waitingAsks("review")).queueing, true);

assert.equal(revealAsk("review", second), true);
await watches.refresh();
assert.deepEqual(seen, [0, 2, 1], "opening one card leaves the other hidden");
assert.ok(userQueue().some(card => card.source === second));
assert.ok(!userQueue().some(card => card.source === first));
assert.equal(revealAsk("other", second), false, "a card opens only under its own kind");
assert.equal(revealAsk("review", join(home, "elsewhere.md")), false);

queueCard(second);
await watches.refresh();
assert.deepEqual(seen, [0, 2, 1, 2]);

stopQueue("review");
await watches.refresh();
assert.deepEqual(seen, [0, 2, 1, 2, 0]);
assert.equal((await waitingAsks("review")).queueing, false);

stop();
closeCard(first);
await watches.refresh();
assert.deepEqual(seen, [0, 2, 1, 2, 0], "a stopped watcher hears nothing");
assert.deepEqual((await waitingAsks("review")).asks.map(ask => ask.file), [second]);
assert.equal(revealAsk("review", first), false, "an answered card does not open");
console.log("ok   waiting cards of a kind are listed, watched and opened one at a time");
