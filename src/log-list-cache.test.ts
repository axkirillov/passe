import assert from "node:assert/strict";
import fs, { mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-log-list-cache-")));
process.env.HOME = home;
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { installSessionPlugins } = await import("./fixture-session-plugins.ts");
installSessionPlugins();
const { start, claim } = await import("./log.ts");
const { logs, logsSliced } = await import("./logs.ts");
const { logDir, roundDir } = await import("./paths.ts");
const { keep, forget } = await import("./archived.ts");
const id = "20261001-100000-cached-log";
const folder = logDir(id);
const summary = join(folder, "SUMMARY.md");
const goal = join(folder, "goal.md");
const cwd = join(home, "tree");
const originalRead = fs.readFileSync;
const originalStat = fs.statSync;

try {
  start(id, "Original title");
  mkdirSync(cwd);
  mkdirSync(roundDir(id), { recursive: true });
  writeFileSync(join(roundDir(id), "worktree"), cwd);
  claim(cwd, id);
  writeFileSync(goal, "# Goal\n\nOriginal words.\n");
  const first = logs()[0];
  assert.equal(first.parts, 3);
  assert.equal(first.title, "Original title");

  const reads: string[] = [];
  const stats: string[] = [];
  fs.readFileSync = ((...args: Parameters<typeof fs.readFileSync>) => {
    if (String(args[0]).startsWith(folder)) reads.push(String(args[0]));
    return originalRead(...args);
  }) as typeof fs.readFileSync;
  Object.defineProperty(fs, "statSync", { value: (...args: Parameters<typeof fs.statSync>) => {
    if (String(args[0]).startsWith(folder)) stats.push(String(args[0]));
    return originalStat(...args);
  } });
  syncBuiltinESMExports();
  assert.deepEqual(logs(), [first]);
  assert.deepEqual(reads, [], "unchanged summary and pages are not read again");
  assert.equal(stats.filter(path => path === goal).length, 1, "each page is statted only once per listing");
  assert.equal(stats.filter(path => path === summary).length, 1, "the summary is statted only once per listing");
  fs.readFileSync = originalRead;
  Object.defineProperty(fs, "statSync", { value: originalStat });
  syncBuiltinESMExports();

  const before = statSync(goal);
  writeFileSync(goal, "# Goal\n\nModified words.\n");
  utimesSync(goal, before.atime, before.mtime);
  assert.match(logs()[0].text, /Modified words/, "same-size edits with a restored mtime are detected");
  const extra = join(folder, "extra.md");
  writeFileSync(extra, "# Extra\n\nNew page.\n");
  writeFileSync(summary, "# Renamed task\n\n- [Extra](extra.md)\n- [Goal](goal.md)\n");
  const changed = logs()[0];
  assert.equal(changed.title, "Renamed task");
  assert.equal(changed.parts, 2);
  assert.equal(changed.entry, extra);
  assert.match(changed.text, /New page/);
  assert.doesNotMatch(changed.text, /What prompted/);
  assert.equal(changed.writtenAt, Math.max(statSync(summary).mtimeMs, statSync(extra).mtimeMs, statSync(goal).mtimeMs));
  rmSync(extra);
  assert.equal(logs()[0].parts, 1, "deleted pages leave the list");
  writeFileSync(summary, "# Loose pages\n\n- [Missing](missing.md)\n");
  assert.equal(logs()[0].parts, 3, "a summary with no surviving entries falls back to loose pages");

  const owner = { sessionId: "live-session", task: cwd };
  assert.equal(logs([owner])[0].session, owner.sessionId);
  assert.equal(logs()[0].session, undefined, "live ownership is not cached");
  keep({ key: "archive", cwd, main: home, worktree: "tree", agent: "pi", sessionId: "old-session",
    log: folder, head: "head", headRef: "refs/passe/test", archivedAt: 100 });
  assert.equal(logs()[0].archived, true, "archive membership stays fresh");
  forget("archive");
  assert.equal(logs()[0].archived, undefined);
  rmSync(cwd, { recursive: true });
  assert.equal(logs()[0].gone, true, "worktree existence stays fresh");
  let pauses = 0;
  const sliced = await logsSliced([], async () => { pauses++; });
  assert.deepEqual(sliced, logs());
  assert.ok(pauses > 0);
  rmSync(folder, { recursive: true });
  assert.deepEqual(logs(), [], "deleted logs leave the list");
  console.log("ok   log metadata is read once, unchanged text is reused, and edits and live state stay fresh");
} finally {
  fs.readFileSync = originalRead;
  Object.defineProperty(fs, "statSync", { value: originalStat });
  syncBuiltinESMExports();
  rmSync(home, { recursive: true, force: true });
}
