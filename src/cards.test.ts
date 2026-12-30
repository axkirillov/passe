import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "passe-cards-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { cardsDir, enterCard, readCards, recentlyAlive } = await import("./cards.ts");

try {
  let now = 0;
  let checks = 0;
  const running = new Set([1, 2]);
  const alive = recentlyAlive(pid => { checks++; return running.has(pid); }, () => now, 2_000);

  for (; now < 1_920; now += 120) for (const pid of [1, 2]) assert.equal(alive(pid), true);
  assert.equal(checks, 2, "a running card server is not checked on every read");

  running.delete(1);
  now = 2_000;
  assert.equal(alive(1), false, "a card server that ended is noticed at the next check");
  assert.equal(alive(1), false);
  assert.equal(alive(2), true);
  assert.equal(checks, 5, "an ended card server is never remembered as running");

  const leave = enterCard("one.md", "http://127.0.0.1:8000", "task", undefined, process.pid, 1);
  enterCard("two.md", "http://127.0.0.1:8001", "task", undefined, process.pid, 2);
  assert.deepEqual((await readCards()).map(card => card.source), ["one.md", "two.md"]);
  leave();
  assert.deepEqual((await readCards()).map(card => card.source), ["two.md"], "a closed card leaves on the next read");
  assert.deepEqual(await readCards(() => false), []);
  assert.deepEqual(readdirSync(cardsDir()), [], "the ticket of an ended card server is removed");
  enterCard("three.md", "http://127.0.0.1:8002", "task", undefined, process.pid, 2);
  assert.deepEqual((await readCards()).map(card => card.source), ["three.md"], "a ticket name used again is read again");
  console.log("ok   repeated card reads check each card server at most once in two seconds");
} finally {
  rmSync(home, { recursive: true, force: true });
}
