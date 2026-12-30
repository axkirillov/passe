import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import "./fixture-catalog.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openSession, type Runtime } from "./lifecycle.ts";
import { lineOf, type Session } from "./line.ts";
import { claim, start } from "./log.ts";
import { adapterFor } from "./multiplexer-plugins.ts";
import { ask, noted, notePath, read, settled } from "./parked.ts";
import { retryWake, unpark } from "./parking.ts";
import { checkRecords } from "./record-check.ts";
import { hostAddress, type HostState } from "./session-host.ts";
import { recordDir, recordsAt } from "./session-record.ts";
import { wakeUpdates } from "./wake-launch.ts";

const home = mkdtempSync(join(tmpdir(), "passe-wake-launch-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi", "session-host");
const { installSessionPlugins } = await import("./fixture-session-plugins.ts");
installSessionPlugins();
const host = adapterFor("session-host");
assert.ok(host.kind === "run");
const original = { ...host };
const machine = { processes: { parents: new Map(), args: new Map() }, panes: { live: new Set<string>(), panes: [] } };
const scan = () => lineOf({ ...machine, args: [] });
try {
  const cwd = join(home, "worktrees", "sample", "wake");
  mkdirSync(cwd, { recursive: true });
  const task = "20261216-120000-wake";
  const log = start(task, "Resume this work");
  claim(cwd, task);
  const { key } = ask({ mode: "park", cwd, worktree: "wake", agent: "claude", sessionId: randomUUID(), pid: 30, log });
  const note = "Read the pending results.";
  noted(key, note);
  const park = settled(key)!;
  const choice = { model: "astra", effort: "high" } as const;
  const sessions: Session[] = [];
  const io: Runtime = {
    sessions: () => sessions, backend: () => "session-host", validate: path => path,
    tmux: () => assert.fail(), received: () => assert.fail(), cont: () => assert.fail(),
    inPane: () => "running", sleep: async () => {}, timeout: 0,
  };
  const launches: string[][] = [];
  let state: HostState = { phase: "outcome-unknown" };
  host.allocateAsync = host.launchAsync = undefined;
  host.allocate = () => hostAddress(randomUUID());
  host.inspect = () => state;
  host.launch = (address, tree, argv) => {
    assert.equal(tree, cwd);
    launches.push(argv);
    if (launches.length === 1) throw new Error("Could not confirm launch");
    assert.ok(read(key), "park retained until ready");
    const ready = { phase: "ready" as const, ready: true, pid: 31 };
    sessions.push({ agent: "pi", sessionId: randomUUID(), pid: ready.pid, cwd, worktree: "wake", address, status: "busy", host: ready } as Session);
    return ready;
  };
  const wake = () => unpark(park, choice, request => openSession(request, io), { text: "CI is green." });
  assert.equal((await wake()).ok, false);
  const [old] = recordsAt(cwd);
  const pane = old.run.pane!;
  let seals = 0;
  host.sealLaunch = address => {
    assert.equal(address, pane);
    seals++;
    return state;
  };
  const retry = () => retryWake(old.id, pane, io);
  const failed = scan();
  assert.equal(failed.failedWakes?.[0]?.record, old.id);
  assert.deepEqual(failed.gone, []);
  const reported = new Set<string>();
  const [notice] = wakeUpdates(failed.failedWakes!, reported);
  assert.equal(notice.action, "Retry");
  assert.equal(notice.exclusiveAction, true);
  assert.deepEqual(wakeUpdates(scan().failedWakes!, reported), []);
  assert.equal((await retryWake(old.id, "stale", io)).ok, false);
  start("different", "Other work");
  claim(cwd, "different");
  assert.equal((await retry()).ok, false);
  claim(cwd, task);
  const report = join(recordDir(old.id), "report.json");
  writeFileSync(report, JSON.stringify({ at: Date.now() }));
  assert.equal((await retry()).ok, false);
  writeFileSync(report, "{");
  assert.equal((await retry()).ok, false);
  rmSync(report);
  writeFileSync(notePath(key), "Changed");
  assert.equal((await retry()).ok, false);
  rmSync(notePath(key));
  assert.equal((await retry()).ok, false);
  writeFileSync(notePath(key), note);
  sessions.push({ cwd } as Session);
  assert.equal((await retry()).ok, false);
  sessions.pop();
  assert.equal(seals, 0);
  for (const phase of ["unknown-run", "outcome-unknown", "started", "ready", "stopping", "ended"] as const) {
    state = { phase };
    assert.equal((await retry()).ok, false, phase);
  }
  assert.equal(seals, 6);
  state = { phase: "launch-error", ready: true };
  assert.equal((await retry()).ok, false);
  assert.deepEqual(read(key), { ...park, message: { text: "CI is green." } });
  assert.equal(launches.length, 1);
  state = { phase: "launch-error" };
  checkRecords({ ...machine, line: scan() });
  assert.equal(scan().failedWakes?.[0]?.record, old.id);
  const [result, duplicate, ordinary] = await Promise.all([retry(), retry(), wake()]);
  assert.ok(result.ok, JSON.stringify(result));
  assert.equal(duplicate.ok, false);
  assert.equal(ordinary.ok, false);
  assert.equal((await retry()).ok, false);
  assert.equal((await wake()).ok, false);
  assert.equal(launches.length, 2);
  assert.equal(launches[1].at(-1), launches[0].at(-1));
  assert.ok(launches[1].at(-1)?.includes(notePath(key)));
  assert.ok(launches[1].at(-1)?.includes(log));
  assert.ok(launches[1].at(-1)?.endsWith("CI is green."), "a retry sends the message again");
  assert.equal(recordsAt(cwd).at(-1)?.model, old.model);
  assert.equal(recordsAt(cwd).at(-1)?.effort, old.effort);
  assert.equal(read(key), undefined);
  assert.ok(existsSync(notePath(key)));
  assert.equal(wakeUpdates([], reported)[0].gone, true);
} finally {
  Object.assign(host, original);
  rmSync(home, { recursive: true, force: true });
}
console.log("ok guarded wake retries preserve the note and refuse stale or uncertain launches");
