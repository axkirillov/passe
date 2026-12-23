import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "passe-pause-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { writeAsk } = await import("./ask.ts");
const { enterCard, cards } = await import("./cards.ts");
const { pauseCards, pausedUntil, queueCard, showWhilePaused, visibleCards, readVisibleCards } = await import("./card-pause.ts");
const { userQueue, readUserQueue, allRequests, inOrder } = await import("./user-queue.ts");
const { pendingCard } = await import("./card-wake.ts");

const now = Date.now();
const until = now + 60000;
function request(kind: string, sessionId: string, at: number) {
  const file = writeAsk(kind, { sessionId }, "Ready?");
  writeFileSync(file + ".persistent", "");
  enterCard(file, "http://127.0.0.1:8000", sessionId, sessionId, process.pid, at);
  return file;
}

const first = request("review", "one", now);
assert.throws(() => pauseCards("review", now));
assert.throws(() => pauseCards("review", NaN));
pauseCards("review", until);
const second = request("review", "two", now + 1);
const other = request("other", "three", now + 2);
assert.deepEqual(userQueue().map(t => t.source), [other]);
assert.deepEqual(await readUserQueue(), userQueue());
assert.equal(allRequests().length, 3);
assert.equal(pendingCard("one")?.card, first);
assert.equal(pendingCard("two")?.card, second);
assert.equal(visibleCards(cards(), until - 1).length, 1);
const released = visibleCards(cards(), until);
assert.deepEqual(released.map(t => t.source), [first, second, other]);
assert.deepEqual(released.map(t => t.at), [until, until, now + 2]);
assert.deepEqual(inOrder([
  { ...released[0]!, name: "late", askedAt: now + 9, pid: 1 },
  { ...released[0]!, name: "early", askedAt: now, pid: 2 },
]).map(t => t.name), ["early", "late"]);
assert.deepEqual(await readVisibleCards(cards(), until), released);
assert.equal(pendingCard("one")?.card, first);
assert.equal(pendingCard("two")?.card, second);

const { pauseNotices } = await import("./card-pause.ts");
const notices: string[] = [];
const deliver = async (id: string, message: string) => {
  notices.push(id);
  assert.match(message, /review card is queued/);
  assert.ok(message.includes(new Date(until).toString()));
  return id !== "two" || notices.filter(one => one === id).length > 1;
};
let hidden: import("./card-pause.ts").PausedCard[] = [];
await readUserQueue(cards => { hidden = cards; });
assert.deepEqual(hidden.map(card => card.file), [first, second]);
const notify = pauseNotices(deliver);
await Promise.all([notify(hidden), notify(hidden)]);
assert.deepEqual(notices.sort(), ["one", "two"]);
await notify(hidden);
await pauseNotices(deliver)(hidden);
assert.deepEqual(notices, ["one", "two", "two"]);
await readVisibleCards(cards(), until, cards => { hidden = cards; });
assert.equal(hidden.length, 0);

const insistent = request("review", "four", now + 3);
showWhilePaused(insistent);
const sources = () => visibleCards(cards(), now + 10).map(t => t.source);
assert.equal(pausedUntil("review"), until);
assert.equal(pausedUntil("review", until), undefined);
assert.equal(pausedUntil("other"), undefined);
assert.deepEqual(sources(), [other, insistent]);
await readVisibleCards(cards(), now + 10, cards => { hidden = cards; });
assert.deepEqual(hidden.map(card => card.file), [first, second]);
assert.deepEqual(await readVisibleCards(cards(), now + 10), visibleCards(cards(), now + 10));
queueCard(insistent);
assert.deepEqual(sources(), [other]);
await readVisibleCards(cards(), now + 10, cards => { hidden = cards; });
assert.deepEqual(hidden.map(card => card.file), [first, second, insistent]);
assert.deepEqual(visibleCards(cards(), until).map(t => t.source), [first, second, other, insistent]);
assert.throws(() => queueCard(other), /pause has ended/);

showWhilePaused(insistent);
assert.deepEqual(sources(), [other, insistent]);
pauseCards("review", until + 1);
assert.deepEqual(sources(), [other]);
