import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import assert from "node:assert/strict";
import cp from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const home = mkdtempSync(join(tmpdir(), "passe-stranded-race-"));
process.env.HOME = home;
process.env.RELAY_QUEUE_DIR = join(home, "queue");
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "tmux");
process.env.PASSE_TMUX = join(home, "tmux-fixture");
const originalAsync = cp.execFile;
const originalSync = cp.execFileSync;
const clock = Date.now;
type Pending = { command: string; resolve: (result: { stdout: string; stderr: string }) => void };
const pending: Pending[] = [];

const oldPane = "fixture-old:@1.%1";
const newPane = "fixture-new:@2.%2";
const paneRow = (target: string, pid: number) => `${target}\t${pid}\t${home}\t100\n`;
const processRow = (pid: number, elapsed: string) => `${pid} 1 S ${elapsed} node session-${pid}\n`;

try {
  Object.defineProperty(cp, "execFile", { value: Object.assign(() => { throw new Error("use promisified fixture"); }, {
    [promisify.custom]: (command: string) => new Promise<{ stdout: string; stderr: string }>((resolve) => { pending.push({ command, resolve }); }),
  }) });
  Object.defineProperty(cp, "execFileSync", { value: () => { throw new Error("no synchronous reads here"); } });
  syncBuiltinESMExports();
  const { readLineSnapshot, stale } = await import("./line.ts");
  const { launchedInPane } = await import("./fixture-records.ts");
  for (const pane of [oldPane, newPane]) launchedInPane(pane, home);
  mkdirSync(join(home, "sessions"));
  const session = (pid: number, tmux: string) =>
    writeFileSync(join(home, "sessions", `${pid}.json`), JSON.stringify({ pid, sessionId: `session-${pid}`, cwd: home, name: `session-${pid}`, kind: "interactive", status: "idle", tmux, startedAt: 100 }));

  let now = clock();
  Date.now = () => now;

  const answer = (command: "ps" | "tmux", stdout: string) => {
    const call = pending.find((one) => (command === "ps") === (one.command === "/bin/ps"))!;
    pending.splice(pending.indexOf(call), 1);
    call.resolve({ stdout, stderr: "" });
  };

  session(100, oldPane);
  const racing = readLineSnapshot();
  answer("tmux", paneRow(oldPane, 100));
  now += 3_000;
  session(200, newPane);
  answer("ps", processRow(100, "01:00") + processRow(200, "00:01"));
  const raced = (await racing).scan().sessions;
  assert.equal(raced.find((one) => one.sessionId === "session-200")?.bucket, "idle", "a session that started after tmux was asked is not stranded by that answer");
  assert.equal(raced.find((one) => one.sessionId === "session-200")?.address, newPane, "and keeps the pane its record names");
  assert.equal(raced.find((one) => one.sessionId === "session-100")?.bucket, "idle");

  stale();
  const settled = readLineSnapshot();
  answer("tmux", paneRow(oldPane, 100));
  answer("ps", processRow(100, "01:00") + processRow(200, "00:10"));
  const lost = (await settled).scan().sessions.find((one) => one.sessionId === "session-200");
  assert.equal(lost?.bucket, "noWindow", "a session older than the reading whose pane is missing is still stranded");
  assert.equal(lost?.address, undefined);

  console.log("ok   a pane reading only strands sessions that started before it was taken");
} finally {
  Date.now = clock;
  Object.defineProperty(cp, "execFile", { value: originalAsync });
  Object.defineProperty(cp, "execFileSync", { value: originalSync });
  syncBuiltinESMExports();
  rmSync(home, { recursive: true, force: true });
}
