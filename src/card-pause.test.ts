import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "passe-pause-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { asksDir, writeAsk } = await import("./ask.ts");
const { enterCard, cards } = await import("./cards.ts");
const { isPaused, pauseCards, queueCard, resumeCards, showWhilePaused, visibleCards, readVisibleCards } = await import("./card-pause.ts");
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
pauseCards("review", now);
const second = request("review", "two", now + 1);
const other = request("other", "three", now + 2);
assert.deepEqual(userQueue().map(t => t.source), [other]);
assert.deepEqual(await readUserQueue(), userQueue());
assert.equal(allRequests().length, 3);
assert.equal(pendingCard("one")?.card, first);
assert.equal(pendingCard("two")?.card, second);
const resumedAt = now + 60_000;
resumeCards("review", resumedAt);
const released = visibleCards(cards());
assert.deepEqual(released.map(t => t.source), [first, second, other]);
assert.deepEqual(released.map(t => t.at), [resumedAt, resumedAt, now + 2]);
assert.deepEqual(await readVisibleCards(cards()), released);
resumeCards("review", resumedAt + 1);
assert.deepEqual(visibleCards(cards()), released, "resuming twice changes nothing");
assert.deepEqual(inOrder([
  { ...released[0]!, name: "late", askedAt: now + 9, pid: 1 },
  { ...released[0]!, name: "early", askedAt: now, pid: 2 },
]).map(t => t.name), ["early", "late"]);
assert.equal(pendingCard("one")?.card, first);
assert.equal(pendingCard("two")?.card, second);

pauseCards("review", now + 5);
pauseCards("review", now + 6);
const { pauseNotices } = await import("./card-pause.ts");
const notices: string[] = [];
const deliver = async (id: string, message: string) => {
  notices.push(id);
  assert.match(message, /review card is queued/);
  assert.match(message, /paused until the user resumes them/);
  return id !== "two" || notices.filter(one => one === id).length > 1;
};
let hidden: import("./card-pause.ts").PausedCard[] = [];
await readUserQueue(cards => { hidden = cards; });
assert.deepEqual(hidden.map(card => [card.file, card.since]), [[first, now + 5], [second, now + 5]], "pausing twice keeps the first pause");
const notify = pauseNotices(deliver);
await Promise.all([notify(hidden), notify(hidden)]);
assert.deepEqual(notices.sort(), ["one", "two"]);
await notify(hidden);
await pauseNotices(deliver)(hidden);
assert.deepEqual(notices, ["one", "two", "two"]);

const insistent = request("review", "four", now + 3);
showWhilePaused(insistent);
const sources = () => visibleCards(cards()).map(t => t.source);
assert.equal(isPaused("review"), true);
assert.equal(isPaused("other"), false);
assert.deepEqual(sources(), [other, insistent]);
await readVisibleCards(cards(), cards => { hidden = cards; });
assert.deepEqual(hidden.map(card => card.file), [first, second]);
assert.deepEqual(await readVisibleCards(cards()), visibleCards(cards()));
queueCard(insistent);
assert.deepEqual(sources(), [other]);
await readVisibleCards(cards(), cards => { hidden = cards; });
assert.deepEqual(hidden.map(card => card.file), [first, second, insistent]);
assert.throws(() => queueCard(other), /pause has ended/);

showWhilePaused(insistent);
assert.deepEqual(sources(), [other, insistent]);
resumeCards("review", resumedAt);
assert.equal(isPaused("review"), false);
assert.deepEqual(sources(), [first, second, other, insistent]);
await readVisibleCards(cards(), cards => { hidden = cards; });
assert.equal(hidden.length, 0);
assert.throws(() => queueCard(insistent), /pause has ended/);
pauseCards("review");
assert.deepEqual(sources(), [other], "a new pause hides cards that an earlier one let through");
writeFileSync(join(asksDir("review"), ".pause"), "not a pause");
assert.equal(isPaused("review"), false);
