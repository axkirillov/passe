import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-task-index-")));
process.env.HOME = home;
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { taskIndex, taskIndexPath } = await import("./task-index.ts");
const { logList } = await import("./log-browser.ts");
const { archivedDir, logDir, requestFile, roundDir, taskDir } = await import("./paths.ts");

const first = "20261229-100000-first";
const second = "20261229-100001-second";
const tree = join(home, "tree");
const page = join(logDir(first), "one.md");
const summary = join(logDir(first), "SUMMARY.md");
const signal = new AbortController().signal;
const file = taskIndexPath();
const ids = [first, second];
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));
let index = taskIndex(signal);

function stored() {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return db.prepare("SELECT rowid, path FROM bodies ORDER BY path").all().map(row => ({ ...row }));
  } finally { db.close(); }
}

try {
  for (const dir of [tree, logDir(first), logDir(second), roundDir(first), archivedDir()]) mkdirSync(dir, { recursive: true });
  writeFileSync(summary, "# First task\n- [One](one.md)\n");
  writeFileSync(page, "Café bright abc-def.42 100%_\n");
  writeFileSync(join(logDir(first), "ignored.md"), "invisible");
  writeFileSync(join(roundDir(first), "worktree"), tree);
  writeFileSync(requestFile(second), "# Second\nFallback request\n");
  const archive = join(archivedDir(), "item.json");
  const record = { key: "key", cwd: tree, worktree: "tree", main: "main", head: "h", headRef: "refs/h", archivedAt: 12, log: logDir(first) };
  writeFileSync(archive, JSON.stringify(record));
  const owners = [{ task: tree, sessionId: "active" }];
  assert.deepEqual(plain(await index.list(owners)), plain(await logList(owners, signal)));
  assert.deepEqual(stored(), []);
  assert.equal(statSync(file).mode & 0o077, 0);
  const interrupted = index.matches(ids, ["cancelled"]);
  index.cancelSearch();
  await assert.rejects(interrupted, /abort/i);
  assert.deepEqual(stored(), []);
  const terms = ["afé", "c-d", ".42", "%_", "invisible", "allback"];
  const expected = { hits: [[first], [first], [first], [first], [], [second]], unreadable: 0 };
  assert.deepEqual(await index.matches(ids, terms), expected);
  const before = stored();
  assert.equal(before.length, 2);
  index.close();
  index = taskIndex(signal);
  const listed = await index.list([]);
  assert.ok(listed.every(book => !book.session && !book.text));
  assert.deepEqual(await index.matches(ids, terms), expected);
  assert.deepEqual(stored(), before);
  assert.deepEqual(await index.matches([second], ["bright"]), { hits: [[]], unreadable: 0 });
  assert.equal((await index.list(owners, first))[0].session, "active");
  assert.deepEqual(stored(), before);
  console.log("ok   tasks: persisted search, substring matching, request fallback and live ownership");

  const old = statSync(page);
  writeFileSync(page + ".new", readFileSync(page, "utf8").replace("bright", "darker"));
  utimesSync(page + ".new", old.atime, old.mtime);
  renameSync(page + ".new", page);
  writeFileSync(archive, JSON.stringify({ ...record, binned: true }));
  writeFileSync(join(roundDir(first), "worktree"), join(home, "gone"));
  const changed = await index.list([], undefined, true);
  assert.deepEqual(plain(changed), plain(await logList([], signal)));
  assert.equal(changed.find(book => book.id === first)?.binnedAt, 12);
  assert.deepEqual(stored(), [before[1]]);
  assert.deepEqual(await index.matches(ids, ["bright", "darker"]), { hits: [[], [first]], unreadable: 0 });

  writeFileSync(summary, "# Changed\n- [One](one.md)\n- [Missing](nested/missing.md)\n");
  await index.list([], undefined, true);
  assert.deepEqual(await index.matches(ids, ["darker"]), { hits: [[]], unreadable: 1 });
  mkdirSync(join(logDir(first), "nested"));
  writeFileSync(join(logDir(first), "nested/missing.md"), "restored");
  rmSync(taskDir(second), { recursive: true, force: true });
  rmSync(archive);
  index.close();
  index = taskIndex(signal);
  const after = await index.list([]);
  assert.deepEqual(after.map(book => [book.id, book.parts, book.title, book.binnedAt]), [[first, 2, "Changed", undefined]]);
  assert.deepEqual(await index.matches([first], ["restored"]), { hits: [[first]], unreadable: 0 });
  assert.equal(stored().length, 1);
  console.log("ok   tasks: replacements, archive, tree, summary, torn pages, deletion and restart");

  index.close();
  writeFileSync(file, "unreadable database");
  index = taskIndex(signal);
  assert.deepEqual(plain(await index.list([])), plain(after));
  assert.deepEqual(await index.matches([first], ["restored"]), { hits: [[first]], unreadable: 0 });
  index.close();
  rmSync(file);
  index = taskIndex(signal);
  await index.list([]);
  assert.deepEqual(await index.matches([first], ["restored"]), { hits: [[first]], unreadable: 0 });
  assert.equal(stored().length, 1);
  writeFileSync(archive, "{");
  for (const refresh of [true, false]) {
    const warnings: string[] = [];
    assert.deepEqual(plain(await index.list([], undefined, refresh, warnings)), plain(after));
    assert.deepEqual(warnings, ["Could not read archived task item.json"]);
  }
  writeFileSync(archive, "{}");
  for (const refresh of [true, false]) {
    const warnings: string[] = [];
    await index.list([], undefined, refresh, warnings);
    assert.deepEqual(warnings, ["Invalid archived task item.json"]);
  }
  await assert.rejects(index.list([], "../bad"), /Invalid task ID/);
  console.log("ok   tasks: file fallback, rebuilding and source errors");
} finally {
  index.close();
  rmSync(home, { recursive: true, force: true });
}
