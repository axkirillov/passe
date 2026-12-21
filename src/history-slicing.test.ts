import assert from "node:assert/strict";
import fs, { mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-history-slicing-")));
process.env.HOME = home;
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { installRequests } = await import("./fixture-requests.ts");
installRequests(process.env.RELAY_QUEUE_DIR);
const { logs, logsSliced } = await import("./logs.ts");
const { history: relays, historySliced: relaysSliced } = await import("./request-history.ts");
const { claim } = await import("./log.ts");
const { keep, forget } = await import("./archived.ts");
const { archivedDir, logDir, roundDir, tasksHome } = await import("./paths.ts");
const { tasksDir } = await import("@axkirillov/relay-contract/paths");

const methods = ["readdirSync", "readFileSync", "realpathSync", "lstatSync", "statSync", "openSync", "readSync"] as const;
const originals = methods.map(method => [method, fs[method]] as const);
const now = Object.getOwnPropertyDescriptor(performance, "now");
let clock = 0;
let pauses = 0;
let reads: { path: string; pause: number }[] = [];

async function sliced<T>(run: (pause: () => Promise<void>) => Promise<T>): Promise<T> {
  reads = [];
  pauses = 0;
  clock = 0;
  let previous = 0;
  const checkBudget = () => {
    assert.ok(clock - previous <= 24, `no setup or row exceeds the budget by more than one work unit: ${clock - previous} ms`);
    previous = clock;
  };
  const result = await run(async () => {
    if (pauses === 0) assert.equal(reads.length, 0, "yield before initial filesystem work");
    checkBudget();
    pauses++;
  });
  checkBudget();
  return result;
}

try {
  for (let i = 0; i < 65; i++) {
    const id = `20261027-100000-task-${i}`;
    const book = logDir(id);
    const tree = join(home, `tree-${i}`);
    mkdirSync(tree);
    mkdirSync(book, { recursive: true });
    mkdirSync(roundDir(id), { recursive: true });
    writeFileSync(join(roundDir(id), "worktree"), tree);
    writeFileSync(join(book, "SUMMARY.md"), `# Book ${i}\n\n- [Goal](goal.md)\n`);
    writeFileSync(join(book, "goal.md"), `# Goal ${i}\n\nOriginal words.\n`);
    for (const file of ["SUMMARY.md", "goal.md"]) utimesSync(join(book, file), i + 1, i + 1);
    const ledger = join(tasksDir(), `ledger-${i}`);
    mkdirSync(ledger, { recursive: true });
    writeFileSync(join(ledger, "task"), tree);
    const round = join(home, id);
    mkdirSync(round);
    writeFileSync(join(round, "sent.md"), `# Relay ${i}\n`);
    writeFileSync(join(round, "meta.json"), JSON.stringify({ shown: false }));
    writeFileSync(join(ledger, id), "");
    keep({ key: `archived-${i}`, cwd: tree, main: home, worktree: `tree-${i}`, agent: "pi", sessionId: `old-${i}`,
      log: book, head: "head", headRef: "refs/passe/test", archivedAt: i + 1 });
  }
  mkdirSync(join(tasksHome(), "no-log"));
  mkdirSync(join(tasksDir(), "no-task"));
  writeFileSync(join(tasksDir(), "not-a-directory"), "");
  const id = "20261027-100000-task-0";
  const owner = { sessionId: "live-session", task: join(home, "tree-0") };
  claim(owner.task, id);
  const unclaimed = { sessionId: "unclaimed-session", task: join(home, "tree-2") };
  rmSync(join(roundDir("20261027-100000-task-3"), "worktree"));
  const mixedId = "20261027-100000-task-5";
  for (const archivedAt of [1000, 700]) keep({ key: `binned-${archivedAt}`, cwd: owner.task, main: home,
    worktree: "tree-5", agent: "pi", sessionId: "old-5", log: logDir(mixedId), head: "head",
    headRef: "refs/passe/test", archivedAt, binned: true });
  const expectedBooks = logs([owner, unclaimed]);
  assert.equal(expectedBooks.find(book => book.id === "20261027-100000-task-2")?.session, unclaimed.sessionId);
  assert.equal(expectedBooks.find(book => book.id === mixedId)?.archived, true);
  assert.equal(expectedBooks.find(book => book.id === mixedId)?.binnedAt, 1000, "archive folding keeps the newest bin record regardless of directory order");
  const expectedRelays = relays();

  Object.defineProperty(performance, "now", { configurable: true, value: () => clock });
  for (const [method, original] of originals) {
    Object.defineProperty(fs, method, { value: (...args: unknown[]) => {
      reads.push({ path: String(args[0]), pause: pauses });
      clock += 2;
      return Reflect.apply(original, fs, args);
    } });
  }
  syncBuiltinESMExports();

  assert.deepEqual(await sliced(pause => logsSliced([owner, unclaimed], pause)), expectedBooks);
  assert.ok(new Set(reads.filter(read => read.path.endsWith("/worktree")).map(read => read.pause)).size > 1,
    "unclaimed owners and orphan logs do not build worktree indexes in one slice");
  assert.ok(new Set(reads.filter(read => read.path.startsWith(archivedDir())).map(read => read.pause)).size > 1,
    "archive records are read in separate slices");
  assert.ok(new Set(reads.filter(read => read.path.endsWith("/log")).map(read => read.pause)).size > 1,
    "log existence checks are sliced, not an upfront directory filter");
  assert.ok(new Set(reads.filter(read => read.path.endsWith("goal.md")).map(read => read.pause)).size > 1,
    "page reads yield across logs");
  assert.deepEqual(await sliced(pause => relaysSliced(pause)), expectedRelays);
  assert.ok(new Set(reads.filter(read => read.path.startsWith(tasksDir())).map(read => read.pause)).size > 1,
    "ledger construction yields before every task is read");
  assert.ok(new Set(reads.filter(read => read.path.endsWith("sent.md")).map(read => read.pause)).size > 1,
    "relay rows yield between slices");

  writeFileSync(join(logDir(id), "goal.md"), "# Goal\n\nChanged words.\n");
  rmSync(logDir("20261027-100000-task-1"), { recursive: true });
  forget("archived-0");
  rmSync(owner.task, { recursive: true });
  const changedBooks = await sliced(pause => logsSliced([], pause));
  assert.deepEqual(changedBooks, logs());
  assert.equal(changedBooks.length, 64);
  const changedBook = changedBooks.find(book => book.id === id)!;
  assert.match(changedBook.text, /Changed words/);
  assert.equal(changedBook.session, undefined);
  assert.equal(changedBook.archived, undefined);
  assert.equal(changedBook.gone, true);

  writeFileSync(join(home, id, "sent.md"), "# Changed relay title\n");
  writeFileSync(join(home, id, "accepted.md"), "Accepted\n");
  rmSync(join(home, "20261027-100000-task-1"), { recursive: true });
  rmSync(join(tasksDir(), "ledger-0", id));
  const changedRelays = await sliced(pause => relaysSliced(pause));
  assert.deepEqual(changedRelays, relays());
  assert.equal(changedRelays.length, 64);
  const changedRelay = changedRelays.find(round => round.id === id)!;
  assert.equal(changedRelay.title, "Changed relay title");
  assert.ok(changedRelay.answeredAt);
  assert.equal(changedRelay.unseen, undefined);
  assert.equal(changedRelay.taskPath, undefined);

  rmSync(home, { recursive: true });
  assert.deepEqual(await sliced(pause => logsSliced([], pause)), []);
  assert.deepEqual(await sliced(pause => relaysSliced(pause)), []);
  console.log("ok   sliced history yields through discovery and rows, preserving order and fresh state");
} finally {
  for (const [method, original] of originals) Object.defineProperty(fs, method, { value: original });
  syncBuiltinESMExports();
  if (now) Object.defineProperty(performance, "now", now);
  else Reflect.deleteProperty(performance, "now");
  rmSync(home, { recursive: true, force: true });
}
