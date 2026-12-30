import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "passe-queue-migration-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { asksDir, writeAsk } = await import("./ask.ts");
const { cards, enterCard } = await import("./cards.ts");
const { visibleCards } = await import("./card-queue.ts");
const { migratePauses, migrateQueues } = await import("./queue-migration.ts");

const now = Date.now();
let asked = 0;
const request = (sessionId: string) => {
  const file = writeAsk("review", { sessionId }, "Ready?");
  enterCard(file, "http://127.0.0.1:8000", sessionId, sessionId, process.pid, now + asked++);
  return file;
};
const hidden = request("one");
const opened = request("two");
const taskHome = dirname(asksDir("review"));
writeFileSync(join(asksDir("review"), ".pause"), JSON.stringify({ since: now }));
writeFileSync(opened + ".show-while-paused", "");
writeFileSync(hidden + ".pause-notice", String(now));

assert.deepEqual(migratePauses(taskHome), []);
assert.deepEqual(migrateQueues(taskHome), []);
const sources = () => visibleCards(cards()).map(card => card.source);
const files = () => readdirSync(asksDir("review"));
assert.deepEqual(sources(), [opened], "hidden cards stay queued and a card opened from the queue stays open");
assert.ok(files().some(name => name.endsWith(".queue-notice")), "a session is not told twice");
assert.ok(!files().some(name => name === ".queue" || name.includes("pause") || name.includes("show-while")));

const later = request("three");
assert.deepEqual(migrateQueues(taskHome), []);
assert.deepEqual(sources().sort(), [opened, later].sort(), "a new card opens after the upgrade");

writeFileSync(join(asksDir("review"), ".queue"), JSON.stringify({ since: now, ended: now + 1 }));
assert.deepEqual(migrateQueues(taskHome), []);
assert.deepEqual(sources().sort(), [opened, later].sort(), "a queue that was off hides nothing");
assert.deepEqual(migrateQueues(join(home, "missing")), []);
console.log("ok   cards hidden by an older build stay in the queue");
