import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import assert from "node:assert/strict";
import cp from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const home = mkdtempSync(join(tmpdir(), "passe-line-async-"));
process.env.HOME = home;
process.env.RELAY_QUEUE_DIR = join(home, "queue");
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "tmux");
process.env.PASSE_TMUX = join(home, "tmux-fixture");
const originalAsync = cp.execFile;
const originalSync = cp.execFileSync;
type Pending = { command: string; resolve: (result: { stdout: string; stderr: string }) => void; reject: (error: Error) => void };
const pending: Pending[] = [];
const syncCalls: string[] = [];
let current = 100;
const processes = (pid: number) => `${pid} 1 S 00:01 node session-${pid}\n`;
const panes = (pid: number) => `fixture-${pid}:@1.%1\t${pid}\t${home}\t100\n`;

function take() {
  const calls = pending.splice(0);
  assert.deepEqual(calls.map(call => call.command).sort(), ["/bin/ps", process.env.PASSE_TMUX].sort());
  return {
    complete(pid: number) { for (const call of calls) call.resolve({ stdout: call.command === "/bin/ps" ? processes(pid) : panes(pid), stderr: "" }); },
    fail() { for (const call of calls) call.reject(new Error("failed fixture")); },
  };
}

try {
  const asyncRead = Object.assign(() => { throw new Error("use the promisified fixture"); }, {
    [promisify.custom]: (command: string) => new Promise<{ stdout: string; stderr: string }>((resolve, reject) => { pending.push({ command, resolve, reject }); }),
  });
  Object.defineProperty(cp, "execFile", { value: asyncRead });
  Object.defineProperty(cp, "execFileSync", { value: (command: string) => {
    syncCalls.push(command);
    if (command === "/bin/ps") return processes(current);
    assert.equal(command, process.env.PASSE_TMUX);
    return panes(current);
  } });
  syncBuiltinESMExports();
  const { scan, scanAsync, reread, stale } = await import("./line.ts");
  const { launchedInPane } = await import("./fixture-records.ts");
  for (const pid of [100, 200, 300]) launchedInPane(`fixture-${pid}:@1.%1`, home);
  mkdirSync(join(home, "sessions"));
  for (const pid of [100, 200, 300]) writeFileSync(join(home, "sessions", `${pid}.json`), JSON.stringify({ pid, sessionId: `session-${pid}`, cwd: home, name: `session-${pid}`, kind: "interactive", status: "idle", tmux: `fixture-${pid}:@1.%1`, startedAt: 100 }));

  assert.equal(scan().sessions[0]?.sessionId, "session-100");
  assert.deepEqual(syncCalls, ["/bin/ps", process.env.PASSE_TMUX], "a synchronous scan reads one coherent pane snapshot, not separate pane lists");

  const background = reread();
  take().complete(100);
  await background;
  syncCalls.length = 0;
  assert.equal(scan().sessions[0]?.sessionId, "session-100");
  assert.equal(syncCalls.length, 0);

  const first = scanAsync();
  const firstCommands = take();
  const second = scanAsync();
  const secondCommands = take();
  let timerRan = false;
  await new Promise<void>(resolve => setImmediate(() => { timerRan = true; resolve(); }));
  assert.equal(timerRan, true, "pending fresh reads leave the event loop available");
  secondCommands.complete(200);
  const secondLine = await second;
  assert.equal(secondLine.sessions[0]?.sessionId, "session-200");
  assert.equal(secondLine.sessions[0]?.address, "fixture-200:@1.%1");
  assert.equal(scan().sessions[0]?.sessionId, "session-100", "menu reads do not replace the scheduled scan's snapshot");

  stale();
  firstCommands.complete(300);
  const firstLine = await first;
  assert.equal(firstLine.sessions[0]?.sessionId, "session-300");
  assert.equal(firstLine.sessions[0]?.address, "fixture-300:@1.%1", "overlapping reads keep their process and pane results together");
  assert.equal(syncCalls.length, 0, "independent async reads never fall back to synchronous subprocesses after invalidation");

  current = 200;
  assert.equal(scan().sessions[0]?.sessionId, "session-200", "subsequent synchronous action checks still read current state");
  assert.deepEqual(syncCalls, ["/bin/ps", process.env.PASSE_TMUX]);

  const failed = scanAsync();
  take().fail();
  assert.equal((await failed).sessions.length, 0, "failed subprocesses do not reuse a previous live line");
  const recovered = scanAsync();
  take().complete(100);
  assert.equal((await recovered).sessions[0]?.sessionId, "session-100");
  assert.equal(syncCalls.length, 2, "failure and recovery remain asynchronous");
  stale();
  console.log("ok   fresh asynchronous line reads isolate overlapping snapshots, leave actions fresh and avoid synchronous retries");
} finally {
  Object.defineProperty(cp, "execFile", { value: originalAsync });
  Object.defineProperty(cp, "execFileSync", { value: originalSync });
  syncBuiltinESMExports();
  rmSync(home, { recursive: true, force: true });
}
