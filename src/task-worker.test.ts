import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSync } from "esbuild";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-task-worker-")));
process.env.HOME = home;
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { installRequests } = await import("./fixture-requests.ts");
installRequests(process.env.RELAY_QUEUE_DIR);
const { installSessionPlugins } = await import("./fixture-session-plugins.ts");
installSessionPlugins();

const { opened } = await import("./about.ts");
const { start } = await import("./log.ts");
const { rememberSession, endSession } = await import("./task-history.ts");
const { archivedDir, roundDir } = await import("./paths.ts");
const { tasksDir } = await import("@axkirillov/relay-contract/paths");
const { taskReader } = await import("./task-reader.ts");
type Session = import("./line.ts").Session;

const id = "20261001-100000-worker-task";
const tree = join(home, "tree");
mkdirSync(tree);
start(id, "Read everything off the main thread.");
mkdirSync(roundDir(id), { recursive: true });
writeFileSync(join(roundDir(id), "accepted.md"), "The request as the human wrote it\n");
writeFileSync(join(roundDir(id), "worktree"), tree);
const began = opened("20261001-110000-first-session").getTime();
rememberSession(id, { agent: "claude", sessionId: "first", cwd: tree, startedAt: began, model: "opus" }, "/first.jsonl", undefined, began + 1000);
endSession(id, { agent: "claude", sessionId: "first" }, opened("20261002-120000-first-session-end").getTime());

function relay(name: string, ledger: string, answer = "# A task request\n") {
  const folder = join(home, name);
  const dir = join(tasksDir(), ledger);
  mkdirSync(folder, { recursive: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "task"), tree);
  writeFileSync(join(dir, name), "");
  writeFileSync(join(folder, "sent.md"), "# A task request\n");
  writeFileSync(join(folder, "accepted.md"), answer);
  writeFileSync(join(folder, "meta.json"), JSON.stringify({ cwd: tree }));
}
relay("20261002-100000-first-relay", "continuity");
relay("20261002-110000-answered-relay", "continuity", "# A task request\n\nThe human wrote this back.\n");

const live = {
  agent: "claude", pid: 1, sessionId: "live", cwd: tree, name: "tree", worktree: tree, status: "working",
  first: false, steps: [], tooFull: false, paused: false, pausing: false, startedAt: opened("20261002-130000-live-session").getTime(),
} as unknown as Session;

const bundle = join(home, "task-worker.cjs");
buildSync({ entryPoints: ["src/task-worker.ts"], bundle: true, platform: "node", format: "cjs", target: "node22", outfile: bundle, logLevel: "silent" });
const reader = taskReader(bundle);
try {
  const { books } = await reader.read({ kind: "list", owners: [] });
  assert.equal(books.length, 1);
  assert.equal(books[0].id, id);
  assert.equal(books[0].title, "Read everything off the main thread.");
  assert.equal(books[0].cwd, tree);
  assert.equal(books[0].text, "", "the listing carries no page text");
  mkdirSync(archivedDir(), { recursive: true });
  const damaged = join(archivedDir(), "damaged.json");
  writeFileSync(damaged, "{");
  const { books: [only], warnings } = await reader.read({ kind: "list", owners: [{ sessionId: "live", task: tree }], only: id });
  assert.deepEqual(warnings, ["Could not read archived task damaged.json"]);
  rmSync(damaged);
  assert.equal(only.session, "live", "a live owner marks its log");
  const { books: [missing] } = await reader.read({ kind: "list", owners: [], only: "20261001-200000-never-started" });
  assert.equal(missing, undefined);
  console.log("ok   task worker: list and single-task reads");

  const texts = await reader.read({ kind: "texts", ids: [id] });
  assert.equal(texts.length, 1);
  assert.match(texts[0].text, /Read everything off the main thread/);
  await assert.rejects(reader.read({ kind: "texts", ids: ["../x"] }), /Invalid log text request/, "a bad request fails inside the worker, not the worker");
  assert.deepEqual(await reader.read({ kind: "matches", ids: [id], terms: ["everything", "absent"] }),
    { hits: [[id], []], unreadable: 0 });
  console.log("ok   task worker: page text and search results");

  const requests = await reader.read({ kind: "requests", ids: [id] });
  assert.deepEqual(requests, { [id]: "A task request\nThe human wrote this back.\nA task request" }, "relay titles and replies filed under the task are joined");
  assert.deepEqual(await reader.read({ kind: "requests", ids: [] }), {});
  console.log("ok   task worker: relay text reads");

  const detail = await reader.read({ kind: "detail", task: id, sessions: [live] });
  assert.equal(detail.id, id);
  assert.match(detail.original ?? "", /The request as the human wrote it/);
  assert.equal(detail.requests.length, 2);
  assert.equal(detail.requests.find(relay => relay.id === "20261002-110000-answered-relay")?.answer.said, "The human wrote this back.");
  assert.ok(detail.sessions.some(session => session.sessionId === "first"), "the recorded conversation is on the page");
  assert.ok(detail.sessions.some(session => session.sessionId === "live"), "a live session posted to the worker is on the page");
  console.log("ok   task worker: task detail with a live session crosses the worker boundary");

  if (process.getuid?.() === 0) {
    console.log("SKIP task worker: strict Relay reads need a user that permissions stop");
  } else {
    const locked = join(tasksDir(), "locked");
    mkdirSync(locked);
    writeFileSync(join(locked, "task"), tree);
    chmodSync(locked, 0o000);
    try {
      await assert.rejects(reader.read({ kind: "requests", ids: [id] }), /EACCES/, "an unreadable Relay ledger makes the search read fail");
      const still = await reader.read({ kind: "detail", task: id, sessions: [] });
      assert.equal(still.requests.length, 2, "the task page still reads what it can");
      assert.deepEqual(await reader.read({ kind: "texts", ids: [id] }), texts, "and the worker survives the failure");
    } finally {
      chmodSync(locked, 0o755);
    }
    assert.deepEqual(await reader.read({ kind: "requests", ids: [id] }), requests, "a readable ledger reads again");
    console.log("ok   task worker: strict Relay reads fail loudly");
  }

  const listing = reader.read({ kind: "list", owners: [] });
  const during = reader.read({ kind: "texts", ids: [id] });
  const after = reader.read({ kind: "detail", task: id, sessions: [] });
  assert.equal((await listing).books.length, 1);
  assert.deepEqual(await during, texts, "a page read is served while the relay scan warms after a listing");
  assert.equal((await after).requests.length, 2, "and a page read waits for the warm scan");
  console.log("ok   task worker: reads interleave with the relay scan a listing starts");

  writeFileSync(join(home, "20261002-110000-answered-relay", "accepted.md"), "# A task request\n\nThe human changed the answer later.\n");
  assert.deepEqual(await reader.read({ kind: "requests", ids: [id] }), { [id]: "A task request\nThe human changed the answer later.\nA task request" },
    "an answer rewritten since the last search is read again");
  const changed = await reader.read({ kind: "detail", task: id, sessions: [] });
  assert.equal(changed.requests.find(relay => relay.id === "20261002-110000-answered-relay")?.answer.said, "The human changed the answer later.");
  console.log("ok   task worker: cached answers follow the files");

  const cold = taskReader(bundle);
  try {
    assert.equal((await cold.read({ kind: "detail", task: id, sessions: [] })).requests.length, 2, "a page read before any scan finds its requests");
  } finally {
    cold.stop();
  }
  console.log("ok   task worker: a page read before any scan finds its requests");

  const warmed = taskReader(bundle);
  try {
    assert.equal(await warmed.read({ kind: "warm" }), null, "a warm request answers at once");
    assert.equal((await warmed.read({ kind: "detail", task: id, sessions: [] })).requests.length, 2, "and the page read after it sees the scan it started");
  } finally {
    warmed.stop();
  }
  console.log("ok   task worker: a warm request starts the relay scan without a listing");

  const stopped = reader.read({ kind: "list", owners: [] });
  reader.stop();
  await assert.rejects(stopped, /closed/);
  await assert.rejects(reader.read({ kind: "list", owners: [] }), /closed/);
  console.log("ok   task worker: stopping ends the worker");
} finally {
  reader.stop();
  rmSync(home, { recursive: true, force: true });
}
console.log("\nall ok");
