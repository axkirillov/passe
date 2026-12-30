import assert from "node:assert/strict";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "passe-card-queue-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { writeAsk } = await import("./ask.ts");
const { enterCard, cards } = await import("./cards.ts");
const { queueCard, queueNotices, readVisibleCards, unqueueCard, visibleCards } = await import("./card-queue.ts");
const { userQueue, readUserQueue, allRequests } = await import("./user-queue.ts");
const { pendingCard } = await import("./card-wake.ts");

const now = Date.now();
function request(kind: string, sessionId: string, at: number) {
  const file = writeAsk(kind, { sessionId }, "Ready?");
  writeFileSync(file + ".persistent", "");
  enterCard(file, "http://127.0.0.1:8000", sessionId, sessionId, process.pid, at);
  return file;
}

const first = request("review", "one", now);
const second = request("review", "two", now + 1);
const other = request("other", "three", now + 2);
const sources = () => userQueue().map(card => card.source);
assert.deepEqual(sources(), [first, second, other], "every new card opens");

queueCard(first);
assert.deepEqual(sources(), [second, other], "queueing one card leaves the others open");
assert.deepEqual(await readUserQueue(), userQueue());
assert.deepEqual(await readVisibleCards(cards()), visibleCards(cards()));
assert.equal(allRequests().length, 3);
assert.equal(pendingCard("one")?.card, first, "a queued card still waits for an answer");
const third = request("review", "four", now + 3);
assert.deepEqual(sources(), [second, other, third], "a new card opens while another is queued");

unqueueCard(first);
assert.deepEqual(sources(), [first, second, other, third], "an opened card returns to its place");
assert.throws(() => queueCard(join(home, "elsewhere.md")), /cannot be queued/);

queueCard(first);
queueCard(second);
const notices: string[] = [];
const deliver = async (id: string, message: string) => {
  notices.push(id);
  assert.match(message, /put your review card in the queue/);
  return id !== "two" || notices.filter(one => one === id).length > 1;
};
let hidden: import("./ask.ts").Ask[] = [];
const read = () => readUserQueue(cards => { hidden = cards; });
await read();
assert.deepEqual(hidden.map(card => card.file), [first, second]);
const notify = queueNotices(deliver);
await Promise.all([notify(hidden), notify(hidden)]);
assert.deepEqual(notices.sort(), ["one", "two"]);
await notify(hidden);
await queueNotices(deliver)(hidden);
assert.deepEqual(notices, ["one", "two", "two"], "a failed notice is sent again and a delivered one is not");
assert.ok(existsSync(first + ".queue-notice"));

unqueueCard(first);
await read();
await notify(hidden);
queueCard(first);
await read();
await notify(hidden);
assert.deepEqual(notices, ["one", "two", "two"], "queueing a card again does not repeat the notice");
console.log("ok   cards are queued one at a time and every new card opens");
