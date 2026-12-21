import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import assert from "node:assert/strict";
import cp from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "passe-line-sender-"));
const queueDir = join(home, "queue");
process.env.HOME = home;
process.env.RELAY_QUEUE_DIR = queueDir;
const { installRequests, relayFixture } = await import("./fixture-requests.ts");
installRequests(process.env.RELAY_QUEUE_DIR);
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi", "tmux");
process.env.PASSE_TMUX = join(home, "tmux-fixture");
const originalSync = cp.execFileSync;
let relayParent = 1;

function enqueue(source: string, url: string, session?: string): void {
  rmSync(queueDir, { recursive: true, force: true });
  mkdirSync(queueDir);
  writeFileSync(join(queueDir, `${Date.now()}-${process.pid}.json`), JSON.stringify({ id: "20261124-120000-the-ask", source, url, session }));
}

try {
  Object.defineProperty(cp, "execFileSync", { value: (command: string) =>
    command === "/bin/ps"
      ? `100 1 S 00:01 claude -p --session-id expo\n200 1 S 00:01 claude\n300 1 S 00:01 claude\n${process.pid} ${relayParent} S 00:01 node relay.js\n`
      : command === process.env.PASSE_TMUX ? "expo:@1.%1\t100\t/\t100\nworker:@2.%2\t200\t/\t100\nnewer:@3.%3\t300\t/\t100\n" : "" });
  syncBuiltinESMExports();
  const { scan } = await import("./line.ts");
  const nudges = relayFixture;
  const { waitingApi } = await import("./waiting-host.ts");
  const parkOnUnansweredRelay = (one: Parameters<typeof nudges.parkOnUnansweredRelay>[1], asked: Set<string>, later: Parameters<typeof nudges.parkOnUnansweredRelay>[3]) => nudges.parkOnUnansweredRelay(waitingApi(), one, asked, later);
  const { launchedInPane } = await import("./fixture-records.ts");
  const repos = join(home, "development", "repos");
  launchedInPane("worker:@2.%2", repos);
  launchedInPane("newer:@3.%3", repos);
  mkdirSync(join(home, "sessions"));
  for (const [pid, sessionId] of [[100, "expo"], [200, "worker"], [300, "newer"]] as const) {
    writeFileSync(join(home, "sessions", `${pid}.json`), JSON.stringify({ pid, sessionId, cwd: repos, kind: "interactive", status: "busy", startedAt: 100 }));
  }
  const round = join(home, "task", "tasks", "20261124-120000-proj-1", "round");
  mkdirSync(round, { recursive: true });
  writeFileSync(join(round, "expo.json"), JSON.stringify({ pid: 100, sessionId: "expo", started: 100, cwd: repos }));
  writeFileSync(join(home, "task", "expo-folders"), repos + "\n");

  const doneAsks = join(home, "task", "done-asks");
  mkdirSync(doneAsks, { recursive: true });
  const card = join(doneAsks, "20261124-120000-worker.md");
  writeFileSync(card, "done\n");
  enqueue(card, "http://127.0.0.1:9/done");
  const done = scan("http://127.0.0.1:9/done");
  assert.equal(done.onScreen?.sessionId, "worker");
  const worker = done.sessions.find(s => s.sessionId === "worker")!;
  assert.equal(worker.request?.onScreen, true);
  assert.equal(worker.request?.onlyDoneAsk, true);
  const staysLive = async (row: typeof worker) => {
    assert.ok(row.address && row.request?.round);
    const idle = { ...row, status: "idle", statusUpdatedAt: 0 };
    assert.equal(await parkOnUnansweredRelay(idle, new Set(), async () => assert.fail("a Done card needs a live session")), false);
  };
  await staysLive(worker);
  relayParent = 200;
  writeFileSync(join(queueDir, `${Date.now() + 1}-${process.pid}.json`), JSON.stringify({ id: "20261124-120001-notes", source: join(home, "notes.md") }));
  const mixed = scan().sessions.find(s => s.sessionId === "worker")!;
  assert.ok(!mixed.request?.onlyDoneAsk, "another open relay still holds the move");
  await staysLive(mixed);
  enqueue(join(home, "notes.md"), "http://127.0.0.1:9/notes");
  const remaining = scan().sessions.find(s => s.sessionId === "worker")!;
  assert.ok(remaining.request && !remaining.request.hasDoneAsk);
  console.log("ok   an open or queued Done card keeps its session live until answered");

  enqueue(card, "http://127.0.0.1:9/done");
  const newer = join(doneAsks, "20261124-120001-newer.md");
  writeFileSync(newer, "done\n");
  writeFileSync(join(queueDir, `${Date.now() + 1}-${process.pid}.json`), JSON.stringify({ source: newer }));
  const ordered = scan("http://127.0.0.1:9/done");
  assert.equal(ordered.onScreen?.sessionId, "worker");
  assert.deepEqual(ordered.sessions.map(s => s.sessionId), ["newer", "worker"], "the sender keeps its place behind a newer relay");

  relayParent = 100;
  enqueue(join(home, "notes.md"), "http://127.0.0.1:9/expo");
  const expo = scan("http://127.0.0.1:9/expo");
  assert.equal(expo.onScreen?.sessionId, "expo");
  assert.equal(expo.expos?.find((s) => s.sessionId === "expo")?.request?.onScreen, true);
  console.log("ok   an expo's relay on screen names the expo");

  relayParent = 1;
  const stranger = scan("http://127.0.0.1:9/expo");
  assert.deepEqual(stranger.onScreen, { document: "the-ask", task: undefined });
  console.log("ok   a document from no known session is on screen without a session");

  const workerRecord = join(home, "task", "sessions", "20261124-120000-wkr1");
  mkdirSync(workerRecord, { recursive: true });
  writeFileSync(join(workerRecord, "record.json"), JSON.stringify({ id: "20261124-120000-wkr1", harnessId: "worker" }));
  enqueue(join(home, "notes.md"), "http://127.0.0.1:9/tagged", "20261124-120000-wkr1");
  const tagged = scan("http://127.0.0.1:9/tagged");
  assert.equal(tagged.onScreen?.sessionId, "worker");
  console.log("ok   a ticket tagged with a session record names that record's session when no process or worktree matches");

  const goneRecord = join(home, "task", "sessions", "20261124-120000-gone");
  mkdirSync(goneRecord, { recursive: true });
  writeFileSync(join(goneRecord, "record.json"), JSON.stringify({ id: "20261124-120000-gone", harnessId: "ended-long-ago" }));
  for (const session of ["20261124-120000-gone", "not a record id"]) {
    enqueue(join(home, "notes.md"), "http://127.0.0.1:9/tagged", session);
    assert.equal(scan("http://127.0.0.1:9/tagged").onScreen?.sessionId, undefined, session);
  }
  console.log("ok   a tag naming no live session, or no record at all, names no session");
} finally {
  Object.defineProperty(cp, "execFileSync", { value: originalSync });
  syncBuiltinESMExports();
  rmSync(home, { recursive: true, force: true });
}
