import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import "./fixture-catalog.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openSession, type Runtime } from "./lifecycle.ts";
import type { Session } from "./line.ts";
import { claim, start } from "./log.ts";
import { adapterFor } from "./multiplexer-plugins.ts";
import { hostAddress, type HostState } from "./session-host.ts";
import { recordsAt } from "./session-record.ts";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-group-wakes-")));
process.env.HOME = home;
process.env.RELAY_QUEUE_DIR = join(home, "queue");
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi", "session-host");
const { installSessionPlugins } = await import("./fixture-session-plugins.ts");
installSessionPlugins();
const host = adapterFor("session-host");
assert.ok(host.kind === "run");
const original = { ...host };

function tree(name: string): string {
  const cwd = join(home, "worktrees", "sample", name);
  mkdirSync(cwd, { recursive: true });
  const task = `20261230-120000-${name}`;
  start(task, "Resume this work");
  claim(cwd, task);
  return cwd;
}

try {
  const sessions: Session[] = [];
  let looks = 0;
  let readyFrom = 0;
  const io: Runtime = {
    sessions: () => assert.fail("a wake does not run the blocking scan"),
    observe: async () => {
      looks++;
      return { sessions: looks >= readyFrom ? [...sessions] : [] };
    },
    backend: () => "session-host", validate: path => path,
    tmux: () => assert.fail(), received: () => assert.fail(), cont: () => assert.fail(),
    inPane: () => assert.fail("a wake does not run the blocking pane check"), sleep: async () => {}, timeout: 0,
  };
  let running = 0;
  let most = 0;
  const launched: string[] = [];
  const starting: HostState = { phase: "started", pid: 40 };
  host.allocateAsync = async () => hostAddress(randomUUID());
  host.allocate = () => assert.fail("the blocking allocation ran");
  host.launch = () => assert.fail("the blocking launch ran");
  host.inspectAsync = async () => starting;
  host.inspect = () => starting;
  host.launchAsync = async (address, cwd) => {
    most = Math.max(most, ++running);
    await new Promise(done => setTimeout(done, 20));
    running--;
    launched.push(cwd);
    const ready = { phase: "ready" as const, ready: true, pid: 100 + launched.length };
    sessions.push({ agent: "claude", sessionId: randomUUID(), pid: ready.pid, cwd, worktree: cwd, address, status: "idle", host: ready } as Session);
    return ready;
  };

  const trees = Array.from({ length: 10 }, (_, at) => tree(`wake-${at}`));
  const opened = await Promise.all(trees.map(cwd => openSession({ cwd, agent: "claude", requireNew: true }, io)));
  assert.deepEqual(opened.filter(one => !one.ok), []);
  assert.equal(launched.length, trees.length);
  assert.ok(most > 1 && most <= 4, `launches overlap, four at most: ${most}`);
  console.log("ok   a group of sessions starts together");

  const shared = tree("asked-twice");
  const twice = await Promise.all([0, 1].map(() => openSession({ cwd: shared, agent: "claude", requireNew: true }, io)));
  assert.deepEqual(twice.map(one => one.ok).sort(), [false, true]);
  assert.equal(launched.filter(cwd => cwd === shared).length, 1);
  assert.equal(recordsAt(shared).length, 1);
  console.log("ok   two starts in one worktree launch one session");

  const slow = tree("slow");
  readyFrom = looks + 3;
  let slept = 0;
  const late = await openSession({ cwd: slow, agent: "claude", requireNew: true }, {
    ...io, timeout: 30, sleep: async () => { slept++; await new Promise(done => setTimeout(done, 60)); },
  });
  assert.ok(late.ok, JSON.stringify(late));
  assert.equal(slept, 1);
  console.log("ok   a session that became ready during the last sleep is not reported as failed");
} finally {
  Object.assign(host, original);
  rmSync(home, { recursive: true, force: true });
}
