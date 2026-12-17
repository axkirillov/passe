import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

assert.ok(global.gc, "run with --expose-gc");
const home = mkdtempSync(join(tmpdir(), "passe-log-cache-"));
process.env.HOME = home;
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { logs } = await import("../src/logs.ts");
const books = 60;
const logPageBytes = 128 * 1024;
const heap = () => { global.gc(); global.gc(); return process.memoryUsage().heapUsed; };
const results = [];
const baseline = heap();
try {
  for (let cycle = 0; cycle < 4; cycle++) {
    const root = join(home, "task/tasks");
    for (let book = 0; book < books; book++) {
      const dir = join(root, `book-${cycle}-${book}`, "log");
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "SUMMARY.md"), "# A log\n\n- [Goal](goal.md)\n- [Status](status.md)\n- [Findings](findings.md)\n");
      for (const name of ["goal", "status", "findings"]) writeFileSync(join(dir, `${name}.md`), `# ${name} ${cycle} ${book}\n`.padEnd(logPageBytes, "x"));
    }
    assert.equal(logs().length, books);
    const loadedMiB = (heap() - baseline) / 2 ** 20;
    rmSync(root, { recursive: true });
    assert.equal(logs().length, 0);
    results.push({ cycle, loadedMiB, afterDeletionMiB: (heap() - baseline) / 2 ** 20 });
  }
  console.log(JSON.stringify({ booksPerCycle: books, logPagesPerBook: 3, logPageBytes, measurement: "Retained JS heap over baseline after forced GC, with returned listings discarded. Four synthetic history replacement cycles; not typical log sizes or whole-app RSS.", results }, null, 2));
} finally {
  rmSync(home, { recursive: true, force: true });
}
