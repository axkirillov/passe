import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openCard } from "./card-document.ts";
import { cardName, cards, closeCard, readCards } from "./cards.ts";

const home = mkdtempSync(join(tmpdir(), "passe-card-"));
const queue = join(home, "queue");
process.env.RELAY_QUEUE_DIR = queue;
const file = join(home, "question.md");
writeFileSync(file, "# Question\n");
try {
  for (const route of ["button", "page"]) {
    const card = await openCard(file, home, home, "session");
    try {
      const [ticket] = cards();
      assert.deepEqual(await readCards(), [ticket]);
      assert.equal(ticket.session, "session");
      assert.ok(ticket.url);
      assert.equal(cardName(ticket.url), ticket.name);
      const url = new URL(ticket.url);
      assert.equal(url.hostname, "127.0.0.1");
      assert.equal((await fetch(url)).status, 200);
      const edited = "# Question\n\nMy answer\n";
      if (route === "button") closeCard(file, edited);
      else assert.equal((await fetch(new URL("/accept", url), { method: "POST", body: edited })).status, 204);
      assert.match(await card.answer, /\+My answer/);
      assert.equal(existsSync(queue), false);
    } finally {
      card.close();
    }
    assert.deepEqual(cards(), []);
    assert.equal(existsSync(file + ".answer"), false);
  }
} finally {
  rmSync(home, { recursive: true, force: true });
}
