import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "passe-queue-migration-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { asksDir, writeAsk } = await import("./ask.ts");
const { cards, enterCard } = await import("./cards.ts");
const { isQueueing, stopQueue, visibleCards } = await import("./card-queue.ts");
const { migratePauses } = await import("./queue-migration.ts");

const now = Date.now();
const request = (sessionId: string) => {
  const file = writeAsk("review", { sessionId }, "Ready?");
  enterCard(file, "http://127.0.0.1:8000", sessionId, sessionId, process.pid, now);
  return file;
};
const hidden = request("one");
const opened = request("two");
const taskHome = dirname(asksDir("review"));
writeFileSync(join(asksDir("review"), ".pause"), JSON.stringify({ since: now }));
writeFileSync(opened + ".show-while-paused", "");
writeFileSync(hidden + ".pause-notice", String(now));

assert.equal(isQueueing("review"), false);
assert.deepEqual(migratePauses(taskHome), []);
assert.equal(isQueueing("review"), true, "a pause from an older build continues as a queue");
assert.deepEqual(visibleCards(cards()).map(card => card.source), [opened], "a card opened during the pause stays open");
assert.ok(readdirSync(asksDir("review")).some(name => name.endsWith(".queue-notice")), "a session is not told twice");
assert.ok(!readdirSync(asksDir("review")).some(name => name.includes("pause")));

stopQueue("review");
writeFileSync(join(asksDir("review"), ".pause"), JSON.stringify({ since: now }));
assert.deepEqual(migratePauses(taskHome), []);
assert.equal(isQueueing("review"), false, "an old pause does not replace a newer queue state");
assert.deepEqual(migratePauses(join(home, "missing")), []);
console.log("ok   a pause saved by an older build becomes a queue");
