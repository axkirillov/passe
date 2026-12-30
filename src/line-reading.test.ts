import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import assert from "node:assert/strict";
import cp from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const home = mkdtempSync(join(tmpdir(), "passe-line-reading-"));
process.env.HOME = home;
process.env.RELAY_QUEUE_DIR = join(home, "queue");
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi", "tmux");
process.env.PASSE_TMUX = join(home, "tmux-fixture");
const originalAsync = cp.execFile;
const originalSync = cp.execFileSync;
type Pending = { command: string; signal?: AbortSignal; resolve: (result: { stdout: string; stderr: string }) => void; reject: (error: Error) => void };
const pending: Pending[] = [];
let syncCalls = 0;
const processes = (pid: number) => `${pid} 1 S 00:01 node session-${pid}\n`;
const panes = (pid: number) => `fixture-${pid}:@1.%1\t${pid}\t${home}\t100\n`;
function take() {
  const calls = pending.splice(0);
  assert.deepEqual(calls.map(call => call.command).sort(), ["/bin/ps", process.env.PASSE_TMUX].sort());
  return {
    calls,
    complete(pid: number) { for (const call of calls) call.resolve({ stdout: call.command === "/bin/ps" ? processes(pid) : panes(pid), stderr: "" }); },
    process: calls.find(call => call.command === "/bin/ps")!,
    pane: calls.find(call => call.command !== "/bin/ps")!,
  };
}

try {
  Object.defineProperty(cp, "execFile", { value: Object.assign(() => { throw new Error("use promisified fixture"); }, {
    [promisify.custom]: (command: string, _args: string[], options: { signal?: AbortSignal }) => new Promise<{ stdout: string; stderr: string }>((resolve, reject) => { pending.push({ command, signal: options.signal, resolve, reject }); }),
  }) });
  Object.defineProperty(cp, "execFileSync", { value: (command: string, args: readonly string[] = []) => {
    if (args.includes("lstart=")) return "Thu Nov 26 10:00:00 2026\n";
    syncCalls++;
    return command === "/bin/ps" ? processes(300) : panes(300);
  } });
  syncBuiltinESMExports();
  const { readLineSnapshot, scan, stale, reread } = await import("./line.ts");
  const { forgetPanes } = await import("./panes.ts");
  const { launchedInPane } = await import("./fixture-records.ts");
  launchedInPane("fixture-100:@1.%1", home);
  mkdirSync(join(home, "sessions"));
  for (const pid of [100, 200, 300]) writeFileSync(join(home, "sessions", `${pid}.json`), JSON.stringify({ pid, sessionId: `session-${pid}`, cwd: home, name: `session-${pid}`, kind: "interactive", status: "idle", tmux: `fixture-${pid}:@1.%1`, startedAt: 100 }));

  const old = readLineSnapshot();
  const oldCommands = take();
  stale();
  const next = readLineSnapshot();
  const nextCommands = take();
  nextCommands.complete(200);
  const fresh = await next;
  assert.equal(fresh.current(), true);
  assert.equal(fresh.tmuxUp, true);
  assert.deepEqual(fresh.scan().sessions, [], "a session passe did not start is not on the line");
  const { beginLeaving, createRecord } = await import("./session-record.ts");
  const before = createRecord({ origin: "launched", agent: "claude", state: "live", run: { worktree: home, startedAt: 50 } }, { cause: "fixture", by: "window" });
  const restarting = createRecord({ origin: "found", previous: before.id, agent: "claude", harnessId: "session-200", state: "live", run: { worktree: home, startedAt: 100 } }, { cause: "fixture", by: "window" });
  beginLeaving(restarting.id, { intent: "restart", within: 60_000, by: "window", detail: { want: { flag: "", label: "Max" } } }, { cause: "fixture", by: "window" });
  const updated = fresh.scan().sessions[0];
  assert.equal(updated?.restarting, "Max", "session records are read when a reading is consumed, not when its subprocesses start");
  assert.deepEqual(updated?.pendingRestart, { flag: "", label: "Max" }, "the row menu can show the pending choice from this same reading");
  assert.equal(updated?.sessionId, "session-200", "a found record that follows a launched one puts its session on the line");
  assert.equal(updated?.origin, "found", "a matched found record carries origin found onto the row");
  assert.equal(fresh.scan().readAge, undefined);
  oldCommands.complete(100);
  const obsolete = await old;
  assert.equal(obsolete.current(), false);
  assert.equal(syncCalls, 0, "invalidation never turns a strict asynchronous read into a synchronous fallback");
  createRecord({ origin: "launched", agent: "claude", harnessId: "session-300", state: "live", run: { worktree: home, startedAt: 100 } }, { cause: "fixture", by: "window" });
  const current = scan().sessions[0];
  assert.equal(current?.sessionId, "session-300", "actions still scan current process and pane state");
  assert.equal(current?.origin, "launched", "a matched launched record carries origin launched onto the row");
  assert.equal(syncCalls, 2);
  forgetPanes();
  assert.equal(fresh.current(), false, "pane-only invalidation also invalidates a coherent line reading");

  const scheduled = reread();
  take().complete(100);
  await scheduled;
  const separate = readLineSnapshot();
  take().complete(200);
  assert.equal((await separate).scan().sessions[0]?.sessionId, "session-200");
  assert.equal(scan().sessions[0]?.sessionId, "session-100", "request-local snapshots do not replace the scheduled reader's cache");
  stale();

  for (const command of ["process", "pane"] as const) {
    const reading = readLineSnapshot();
    const calls = take();
    const error = new Error(`${command} fixture failed`);
    calls[command].reject(error);
    calls[command === "process" ? "pane" : "process"].resolve({ stdout: "", stderr: "" });
    await assert.rejects(reading, failure => failure === error, "failed reads are not reported as a successful empty line");
  }

  for (const stderr of [
    "no server running on /tmp/fixture-socket\n",
    "error connecting to /tmp/fixture-socket (No such file or directory)\n",
    "error connecting to /tmp/fixture-socket (Connection refused)\n",
    "failed to connect to server: No such file or directory\n",
  ]) {
    const reading = readLineSnapshot();
    const calls = take();
    calls.process.resolve({ stdout: "", stderr: "" });
    calls.pane.reject(Object.assign(new Error("tmux offline"), { code: 1, stderr }));
    const absent = await reading;
    assert.equal(absent.current(), true);
    assert.equal(absent.tmuxUp, false);
    assert.equal(absent.scan().sessions.length, 0, "a successful empty process read with no tmux server clears vanished sessions");
  }

  const denied = readLineSnapshot();
  const deniedCommands = take();
  deniedCommands.process.resolve({ stdout: "", stderr: "" });
  deniedCommands.pane.reject(Object.assign(new Error("tmux denied"), { code: 1, stderr: "error connecting to /tmp/fixture-socket (Permission denied)" }));
  await assert.rejects(denied, /tmux denied/, "an inaccessible server is not treated as an absent server");

  const controller = new AbortController();
  const cancelled = readLineSnapshot(controller.signal);
  const cancelledCommands = take();
  assert.ok(cancelledCommands.calls.every(call => call.signal === controller.signal));
  controller.abort();
  cancelledCommands.complete(100);
  assert.equal((await cancelled).current(), false, "late results after cancellation are unusable even if the transport ignores abort");
  assert.equal(syncCalls, 2);
  const { reticket, useIssueSources } = await import("./tickets.ts");
  const { inboxSource } = await import("../plugins/jira-inbox/index.ts");
  useIssueSources([{ name: "jira", issueLink: inboxSource.issueLink }]);
  const tree = join(home, "worktrees", "proj-107");
  mkdirSync(tree, { recursive: true });
  writeFileSync(join(tree, ".git"), "gitdir: /nowhere\n");
  const taskDir = join(home, "task", "tasks", "20261001-100004-tree");
  mkdirSync(join(taskDir, "round"), { recursive: true });
  writeFileSync(join(taskDir, "request.md"), "https://example.atlassian.net/browse/PROJ-107\n");
  writeFileSync(join(taskDir, "round", "worktree"), tree + "\n");
  const nested = join(tree, "src");
  mkdirSync(nested);
  reticket([nested], 0);
  const workerRow = { cwd: nested, sessionId: "worker-row" };
  const fromWorker = readLineSnapshot(undefined, {
    args: () => [],
    scan: async () => ({ sessions: [workerRow], expos: [workerRow], gone: [], parked: [workerRow], scheduled: [workerRow] } as never),
  });
  take().complete(100);
  const workerLine = (await fromWorker).scanned!.line;
  assert.deepEqual(
    [workerLine.sessions[0].ticket?.key, workerLine.expos![0].ticket?.key, workerLine.parked[0].ticket?.key, workerLine.scheduled[0].ticket?.key],
    ["PROJ-107", "PROJ-107", "PROJ-107", "PROJ-107"],
    "rows a worker scanned carry the ticket the main thread knows",
  );

  const clock = Date.now;
  try {
    let now = clock();
    Date.now = () => now;
    const delayed = readLineSnapshot();
    take().complete(100);
    const aging = await delayed;
    assert.equal(aging.current(), true);
    now += 6001;
    assert.equal(aging.current(), false, "an old reading expires even without explicit invalidation");
  } finally { Date.now = clock; }
  console.log("ok   strict line readings preserve failures, isolate snapshots, detect invalidation and leave action checks fresh");
} finally {
  Object.defineProperty(cp, "execFile", { value: originalAsync });
  Object.defineProperty(cp, "execFileSync", { value: originalSync });
  syncBuiltinESMExports();
  rmSync(home, { recursive: true, force: true });
}
