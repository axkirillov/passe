import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { hasChildProcesses, hasProcChild, hasPsChild, parseStatPpid, watchChildExit } from "./child-processes.mjs";

test("parseStatPpid reads ppid even when comm contains spaces and parentheses", () => {
  assert.equal(parseStatPpid("1234 (gh (watch) job) S 999 1234 999 0 -1"), 999);
  assert.equal(parseStatPpid("500 (node) R 42 500 42"), 42);
  assert.equal(parseStatPpid("malformed"), undefined);
});

test("hasProcChild uses task children files when present", () => {
  const proc = mkdtempSync(join(tmpdir(), "passe-proc-children-"));
  try {
    mkdirSync(join(proc, "100", "task", "100"), { recursive: true });
    mkdirSync(join(proc, "100", "task", "101"), { recursive: true });
    writeFileSync(join(proc, "100", "task", "100", "children"), "");
    writeFileSync(join(proc, "100", "task", "101", "children"), "");
    assert.equal(hasProcChild(100, proc), false);

    writeFileSync(join(proc, "100", "task", "101", "children"), "200 \n");
    assert.equal(hasProcChild(100, proc), true);
  } finally {
    rmSync(proc, { recursive: true, force: true });
  }
});

test("hasProcChild falls back to scanning /proc/<pid>/stat when children files are unavailable", () => {
  const proc = mkdtempSync(join(tmpdir(), "passe-proc-stat-"));
  try {
    mkdirSync(join(proc, "100", "task", "100"), { recursive: true });
    mkdirSync(join(proc, "200"), { recursive: true });
    writeFileSync(join(proc, "200", "stat"), "200 (sleep) S 1 200 1");
    assert.equal(hasProcChild(100, proc), false);

    mkdirSync(join(proc, "201"), { recursive: true });
    writeFileSync(join(proc, "201", "stat"), "201 (gh watch) S 100 201 100");
    assert.equal(hasProcChild(100, proc), true);
  } finally {
    rmSync(proc, { recursive: true, force: true });
  }
});

test("hasPsChild ignores the ps helper pid and matches real children", () => {
  const output = "  10     1\n  20   100\n  21   100\n";
  assert.equal(hasPsChild(output, 100, 20), true);
  assert.equal(hasPsChild("  10     1\n  20   100\n", 100, 20), false);
});

test("hasChildProcesses detects a real child process via both /proc and ps", async () => {
  assert.equal(hasChildProcesses(process.pid, "linux"), false);
  assert.equal(hasChildProcesses(process.pid, "darwin"), false);

  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  try {
    assert.equal(hasChildProcesses(process.pid, "linux"), true);
    assert.equal(hasChildProcesses(process.pid, "darwin"), true);
  } finally {
    const exited = new Promise((resolve) => child.once("close", resolve));
    child.kill();
    await exited;
  }

  assert.equal(hasChildProcesses(process.pid, "linux"), false);
  assert.equal(hasChildProcesses(process.pid, "darwin"), false);
});

test("watchChildExit stays silent while children remain and fires once when they exit", async () => {
  let alive = true;
  let cleared = 0;
  const stop = watchChildExit(() => { cleared++; }, { intervalMs: 10, hasChildren: () => alive });
  try {
    await new Promise((resolve) => setTimeout(resolve, 35));
    assert.equal(cleared, 0);
    alive = false;
    await new Promise((resolve) => setTimeout(resolve, 35));
    assert.equal(cleared, 1);
    await new Promise((resolve) => setTimeout(resolve, 35));
    assert.equal(cleared, 1);
  } finally {
    stop();
  }
});

test("watchChildExit can be cancelled before children exit", async () => {
  let cleared = 0;
  const stop = watchChildExit(() => { cleared++; }, { intervalMs: 10, hasChildren: () => false });
  stop();
  await new Promise((resolve) => setTimeout(resolve, 35));
  assert.equal(cleared, 0);
});
