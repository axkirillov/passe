import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fixtureProcesses, readFixtureProcesses, stopFixtureProcesses } from "./fixture-processes.ts";

const table = `
  10 1 claude --session-id fixture
  11 10 /bin/sleep 100
  20 1 claude --session-id other
  21 20 /bin/sleep 100
  30 1 /usr/bin/vim notes
  31 30 /bin/sleep 100
`;
assert.deepEqual(fixtureProcesses(new Set([10]), table).map(({ pid }) => pid), [11, 10]);
assert.deepEqual(fixtureProcesses(new Set([10, 30]), table).map(({ pid }) => pid), [11, 10], "a recorded pid now held by another program is left alone");
assert.deepEqual(fixtureProcesses(new Set([10]), ""), []);

const privateHome = mkdtempSync(join(tmpdir(), "passe-integration-cleanup-"));
const ready = join(privateHome, "ready.json");
const unrelated = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
const fixture = spawn(process.execPath, ["-e", `
  const {spawn} = require('node:child_process');
  const {appendFileSync, writeFileSync} = require('node:fs');
  process.title = 'claude --session-id fixture-cleanup';
  appendFileSync(process.argv[1] + '/fixture-pids', process.pid + '\\n');
  const child = spawn(process.execPath, ['-e', "setInterval(() => {}, 1000)"], {stdio:'ignore'});
  writeFileSync(process.argv[2], JSON.stringify({child:child.pid}));
  setInterval(() => {}, 1000);
`, privateHome, ready], { stdio: "ignore" });
let childPid: number | undefined;
try {
  const deadline = Date.now() + 5_000;
  while (!existsSync(ready) && Date.now() < deadline) await sleep(20);
  assert.ok(existsSync(ready), "the private fixture started");
  childPid = JSON.parse(readFileSync(ready, "utf8")).child;
  assert.deepEqual(new Set(readFixtureProcesses(privateHome).map(({ pid }) => pid)), new Set([fixture.pid, childPid]));
  await assert.rejects(async () => {
    try { throw new Error("fixture assertion failed"); }
    finally { await stopFixtureProcesses(privateHome); }
  }, /fixture assertion failed/);
  assert.deepEqual(readFixtureProcesses(privateHome), []);
  const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  const stoppedBy = Date.now() + 5_000;
  while (childPid && alive(childPid) && Date.now() < stoppedBy) await sleep(20);
  assert.equal(alive(fixture.pid!), false, "the fake agent was stopped");
  assert.equal(alive(childPid!), false, "its child was stopped too");
  assert.equal(alive(unrelated.pid!), true, "a process outside the fixture was untouched");
  await stopFixtureProcesses(privateHome);
} finally {
  fixture.kill("SIGKILL");
  unrelated.kill("SIGKILL");
  if (childPid) { try { process.kill(childPid, "SIGKILL"); } catch {} }
  rmSync(privateHome, { recursive: true, force: true });
}
console.log("fixture cleanup: orphan roots and descendants only, including a failing assertion; unrelated processes survive");
