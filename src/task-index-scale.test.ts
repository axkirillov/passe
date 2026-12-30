import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serialize } from "node:v8";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-task-scale-")));
process.env.HOME = home;
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { taskIndex } = await import("./task-index.ts");
const { logList, logTexts } = await import("./log-browser.ts");
const { logDir, roundDir, taskDir } = await import("./paths.ts");

const signal = new AbortController().signal;
const ids = Array.from({ length: 256 }, (_, i) => `20261027-100000-task-${i}`);
const terms = ["worker", "e-42"];
const rows: { reader: string; listMs: number; searchMs: number; searchBytes: number }[] = [];

async function measure(reader: string, index?: ReturnType<typeof taskIndex>) {
  const start = performance.now();
  const books = index ? await index.list([]) : await logList([], signal);
  const listed = performance.now();
  const keys = books.map(book => book.id);
  let matched: string[];
  let payload: unknown;
  if (index) {
    const { hits, unreadable } = await index.matches(keys, terms);
    assert.equal(unreadable, 0);
    matched = keys.filter(id => hits.every(found => found.includes(id)));
    payload = hits;
  } else {
    const texts = [];
    for (let at = 0; at < keys.length; at += 16) texts.push(...await logTexts(keys.slice(at, at + 16), signal));
    matched = texts.filter(({ text }) => {
      const folded = text.toLowerCase();
      return terms.every(term => folded.includes(term));
    }).map(({ id }) => id);
    payload = texts;
  }
  rows.push({ reader, listMs: Math.round(listed - start), searchMs: Math.round(performance.now() - listed), searchBytes: serialize(payload).length });
  return { keys, matched };
}

try {
  for (const [i, id] of ids.entries()) {
    mkdirSync(logDir(id), { recursive: true });
    mkdirSync(roundDir(id), { recursive: true });
    writeFileSync(join(roundDir(id), "worktree"), join(home, `tree-${i}`));
    writeFileSync(join(logDir(id), "SUMMARY.md"), "# Task\n- [A](a.md)\n- [B](b.md)\n- [C](c.md)\n");
    for (const page of ["a", "b", "c"]) writeFileSync(join(logDir(id), page + ".md"), `Worker\nIssue-${i}\n${"Some task text. ".repeat(128)}`);
  }
  const files = await measure("files");
  assert.deepEqual(files.matched, [ids[42]]);
  for (const file of [":memory:", undefined]) {
    const kind = file ? "memory" : "disk";
    const first = taskIndex(signal, file);
    try {
      assert.deepEqual(await measure(kind + " cold", first), files);
      assert.deepEqual(await measure(kind + " reopened", first), files);
    } finally { first.close(); }
    const next = taskIndex(signal, file);
    try {
      assert.deepEqual(await measure(kind + " restarted", next), files);
      assert.ok(rows.at(-1)!.searchBytes < rows[0].searchBytes);
    } finally { next.close(); }
  }
  writeFileSync(join(logDir(ids[1]), "a.md"), "Worker issue-42");
  rmSync(taskDir(ids[42]), { recursive: true, force: true });
  const changed = taskIndex(signal);
  try {
    const result = await measure("disk after edits", changed);
    assert.equal(result.keys.length, ids.length - 1);
    assert.deepEqual(result.matched, [ids[1]]);
  } finally { changed.close(); }
  console.log("task index comparison", JSON.stringify(rows));
} finally {
  rmSync(home, { recursive: true, force: true });
}
