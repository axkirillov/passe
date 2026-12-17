import assert from "node:assert/strict";
import fs, { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-log-cache-")));
process.env.HOME = home;
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { logs, logsSliced } = await import("./logs.ts");
const { logDir, tasksHome } = await import("./paths.ts");
const readFile = fs.readFileSync;
const statFile = fs.statSync;
const now = Object.getOwnPropertyDescriptor(performance, "now");
const reads: string[] = [];
const stats: string[] = [];
const unreadable = new Set<string>();
const missing = new Set<string>();
let clock = 0;

function summary(id: string, logPages: string[]) {
  writeFileSync(join(logDir(id), "SUMMARY.md"), `# ${id}\n\n${logPages.map(name => `- [${name}](${name}.md)`).join("\n")}\n`);
}

function book(id: string, logPages = ["goal"]) {
  const path = logDir(id);
  mkdirSync(path, { recursive: true });
  summary(id, logPages);
  for (const name of logPages) writeFileSync(join(path, `${name}.md`), `# ${id} ${name}\n\nWords.\n`);
  return join(path, `${logPages[0]}.md`);
}

function reset() {
  rmSync(tasksHome(), { recursive: true, force: true });
  logs();
  reads.length = 0;
  stats.length = 0;
}

function readCount(path: string) {
  return reads.filter(read => read === path).length;
}

try {
  Object.defineProperty(fs, "readFileSync", { value: (...args: Parameters<typeof readFile>) => {
    const path = String(args[0]);
    reads.push(path);
    if (unreadable.has(path)) throw new Error("unreadable fixture");
    return Reflect.apply(readFile, fs, args);
  } });
  Object.defineProperty(fs, "statSync", { value: (...args: Parameters<typeof statFile>) => {
    const path = String(args[0]);
    stats.push(path);
    if (missing.has(path)) throw new Error("missing fixture");
    return Reflect.apply(statFile, fs, args);
  } });
  syncBuiltinESMExports();
  Object.defineProperty(performance, "now", { configurable: true, value: () => clock += 10 });

  const goal = book("pages", ["goal", "status"]);
  const status = join(logDir("pages"), "status.md");
  const expected = logs();
  reads.length = 0;
  assert.deepEqual(await logsSliced([], async () => {}), expected);
  assert.equal(readCount(goal), 0, "warm sliced listings reuse unchanged page text");
  assert.equal(readCount(status), 0);
  assert.equal(readCount(join(logDir("pages"), "SUMMARY.md")), 0);
  summary("pages", ["goal"]);
  assert.equal(logs()[0].parts, 1);
  summary("pages", ["goal", "status"]);
  reads.length = 0;
  assert.equal(logs()[0].parts, 2);
  assert.equal(readCount(goal), 0, "retained pages stay warm");
  assert.equal(readCount(status), 1, "unlisted pages are evicted even if still on disk");

  const parked = join(home, "parked-log");
  renameSync(logDir("pages"), parked);
  assert.deepEqual(logs(), []);
  renameSync(parked, logDir("pages"));
  reads.length = 0;
  assert.deepEqual(logs().map(row => row.text), expected.map(row => row.text));
  assert.equal(readCount(goal), 1, "removed logs release their unchanged page text");
  assert.equal(readCount(status), 1);

  missing.add(status);
  assert.equal(logs()[0].parts, 1);
  missing.delete(status);
  reads.length = 0;
  assert.equal(logs()[0].parts, 2);
  assert.equal(readCount(status), 1, "failed stats evict earlier cached text");

  const privateGoal = book("unreadable");
  unreadable.add(privateGoal);
  assert.equal(logs().find(row => row.id === "unreadable")?.text, "");
  reads.length = 0;
  logs();
  assert.equal(readCount(privateGoal), 1, "failed reads are retried on the next listing");
  unreadable.delete(privateGoal);
  reads.length = 0;
  assert.match(logs().find(row => row.id === "unreadable")!.text, /Words/);
  assert.equal(readCount(privateGoal), 1, "recovered reads need no metadata change");

  reset();
  const first = book("a");
  const second = book("b");
  logs();
  renameSync(logDir("a"), parked);
  stats.length = 0;
  const cancelled = new Error("cancelled fixture");
  await assert.rejects(logsSliced([], async () => {
    if (stats.includes(join(logDir("b"), "SUMMARY.md"))) throw cancelled;
  }), error => error === cancelled);
  renameSync(parked, logDir("a"));
  reads.length = 0;
  assert.equal(logs().length, 2);
  assert.equal(readCount(first), 0, "a cancelled listing does not evict the completed cache");
  assert.equal(readCount(second), 0);

  reset();
  const olderGoal = book("a");
  book("b");
  let unblock!: () => void;
  let arrived!: () => void;
  const gate = new Promise<void>(resolve => { unblock = resolve; });
  const paused = new Promise<void>(resolve => { arrived = resolve; });
  let held = false;
  const older = logsSliced([], async () => {
    if (!held && stats.includes(olderGoal)) {
      held = true;
      arrived();
      await gate;
    }
  });
  await paused;
  let newerGoal: string;
  try {
    renameSync(logDir("a"), parked);
    newerGoal = book("c");
    assert.deepEqual(logs().map(row => row.id).sort(), ["b", "c"]);
  } finally {
    unblock();
    await older;
  }
  renameSync(parked, logDir("a"));
  reads.length = 0;
  assert.equal(logs().length, 3);
  assert.equal(readCount(olderGoal), 1, "an older listing cannot resurrect text evicted by a newer completed listing");
  assert.equal(readCount(newerGoal), 0, "an older listing cannot discard the newer completed cache");

  reset();
  const removedGoal = book("a");
  book("b");
  logs();
  renameSync(logDir("a"), parked);
  stats.length = 0;
  const completionGate = new Promise<void>(resolve => { unblock = resolve; });
  const completionPaused = new Promise<void>(resolve => { arrived = resolve; });
  held = false;
  const completing = logsSliced([], async () => {
    if (!held && stats.includes(join(logDir("b"), "SUMMARY.md"))) {
      held = true;
      arrived();
      await completionGate;
    }
  });
  await completionPaused;
  try {
    await assert.rejects(logsSliced([], async () => { throw cancelled; }), error => error === cancelled);
  } finally {
    unblock();
    await completing;
  }
  renameSync(parked, logDir("a"));
  reads.length = 0;
  assert.equal(logs().length, 2);
  assert.equal(readCount(removedGoal), 1, "a newer cancelled listing does not stop an older successful listing from publishing");

  console.log("ok   log caches reuse current text, evict absent files, retry errors and preserve newer completed listings");
} finally {
  Object.defineProperty(fs, "readFileSync", { value: readFile });
  Object.defineProperty(fs, "statSync", { value: statFile });
  syncBuiltinESMExports();
  if (now) Object.defineProperty(performance, "now", now);
  else Reflect.deleteProperty(performance, "now");
  rmSync(home, { recursive: true, force: true });
}
