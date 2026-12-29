import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "passe-card-queue-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { asksDir, writeAsk } = await import("./ask.ts");
const { enterCard, cards } = await import("./cards.ts");
const { isQueueing, startQueue, queueCard, stopQueue, showWhileQueueing, visibleCards, readVisibleCards } = await import("./card-queue.ts");
const { userQueue, readUserQueue, allRequests, inOrder } = await import("./user-queue.ts");
const { pendingCard } = await import("./card-wake.ts");

const now = Date.now();
function request(kind: string, sessionId: string, at: number) {
  const file = writeAsk(kind, { sessionId }, "Ready?");
  writeFileSync(file + ".persistent", "");
  enterCard(file, "http://127.0.0.1:8000", sessionId, sessionId, process.pid, at);
  return file;
}

const first = request("review", "one", now);
startQueue("review", now);
const second = request("review", "two", now + 1);
const other = request("other", "three", now + 2);
assert.deepEqual(userQueue().map(t => t.source), [other]);
assert.deepEqual(await readUserQueue(), userQueue());
assert.equal(allRequests().length, 3);
assert.equal(pendingCard("one")?.card, first);
assert.equal(pendingCard("two")?.card, second);
const stoppedAt = now + 60_000;
stopQueue("review", stoppedAt);
const released = visibleCards(cards());
assert.deepEqual(released.map(t => t.source), [first, second, other]);
assert.deepEqual(released.map(t => t.at), [stoppedAt, stoppedAt, now + 2]);
assert.deepEqual(await readVisibleCards(cards()), released);
stopQueue("review", stoppedAt + 1);
assert.deepEqual(visibleCards(cards()), released, "turning the queue off twice changes nothing");
assert.deepEqual(inOrder([
  { ...released[0]!, name: "late", askedAt: now + 9, pid: 1 },
  { ...released[0]!, name: "early", askedAt: now, pid: 2 },
]).map(t => t.name), ["early", "late"]);
assert.equal(pendingCard("one")?.card, first);
assert.equal(pendingCard("two")?.card, second);

startQueue("review", now + 5);
startQueue("review", now + 6);
const { queueNotices } = await import("./card-queue.ts");
const notices: string[] = [];
const deliver = async (id: string, message: string) => {
  notices.push(id);
  assert.match(message, /review card is queued/);
  assert.match(message, /stay in the queue until the user turns it off/);
  return id !== "two" || notices.filter(one => one === id).length > 1;
};
let hidden: import("./card-queue.ts").QueuedCard[] = [];
await readUserQueue(cards => { hidden = cards; });
assert.deepEqual(hidden.map(card => [card.file, card.since]), [[first, now + 5], [second, now + 5]], "turning the queue on twice keeps the first start");
const notify = queueNotices(deliver);
await Promise.all([notify(hidden), notify(hidden)]);
assert.deepEqual(notices.sort(), ["one", "two"]);
await notify(hidden);
await queueNotices(deliver)(hidden);
assert.deepEqual(notices, ["one", "two", "two"]);

const insistent = request("review", "four", now + 3);
showWhileQueueing(insistent);
const sources = () => visibleCards(cards()).map(t => t.source);
assert.equal(isQueueing("review"), true);
assert.equal(isQueueing("other"), false);
assert.deepEqual(sources(), [other, insistent]);
await readVisibleCards(cards(), cards => { hidden = cards; });
assert.deepEqual(hidden.map(card => card.file), [first, second]);
assert.deepEqual(await readVisibleCards(cards()), visibleCards(cards()));
queueCard(insistent);
assert.deepEqual(sources(), [other]);
await readVisibleCards(cards(), cards => { hidden = cards; });
assert.deepEqual(hidden.map(card => card.file), [first, second, insistent]);
assert.throws(() => queueCard(other), /queue is off/);

showWhileQueueing(insistent);
assert.deepEqual(sources(), [other, insistent]);
stopQueue("review", stoppedAt);
assert.equal(isQueueing("review"), false);
assert.deepEqual(sources(), [first, second, other, insistent]);
await readVisibleCards(cards(), cards => { hidden = cards; });
assert.equal(hidden.length, 0);
assert.throws(() => queueCard(insistent), /queue is off/);
startQueue("review");
assert.deepEqual(sources(), [other], "a new queue hides cards that an earlier one let through");
writeFileSync(join(asksDir("review"), ".queue"), "not a queue");
assert.equal(isQueueing("review"), false);
