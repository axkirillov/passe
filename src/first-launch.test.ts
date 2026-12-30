import "./fixture-harness-host.ts";
import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import "./fixture-workflow-host.ts";
import "./fixture-catalog.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { workflowActivityUpdates, type Block } from "../plugins/workflows/blocked-workflows.ts";
import { expoIdentity, markUnrouted } from "./expo.ts";
import { firstLaunchUpdates, lateLaunches, launchStillRunning, type FirstLaunch } from "./first-launch.ts";
import { plantWorkflows } from "./fixture-workflows.ts";
import { startDirectSession, endFirstLaunch, retryFirstLaunch, retryWorkflow, routeLateLaunch, startSession, tickWorkflows, type Runtime } from "./lifecycle.ts";
import { lineOf, plainText, type Session } from "./line.ts";
import { claim, start } from "./log.ts";
import { adapterFor } from "./multiplexer-plugins.ts";
import { roundDir, workflowsDir } from "./paths.ts";
import { checkRecords } from "./record-check.ts";
import { hostAddress, type HostState } from "./session-host.ts";
import { allRecords, changeState, createRecord, readRecord, recordDir, recordsAt } from "./session-record.ts";
import { gatherSessions } from "./sessions-cli.ts";
import { transcriptFile } from "../plugins/claude/transcript.ts";
import { snapshot } from "../plugins/workflows/workflow.ts";
import { lockFolder } from "./folder-lock.ts";
import * as workflow from "../plugins/workflows/workflow-run.ts";

const home = mkdtempSync(join(tmpdir(), "passe-first-launch-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi", "tmux", "session-host");
const { installSessionPlugins } = await import("./fixture-session-plugins.ts");
installSessionPlugins();
const host = adapterFor("session-host");
assert.ok(host.kind === "run");
const original = { ...host };
const states = new Map<string, HostState>();
const machine = { processes: { parents: new Map(), args: new Map() }, panes: { live: new Set<string>(), panes: [] } };
const scan = () => lineOf({ ...machine, args: [] });
try {
  mkdirSync(workflowsDir(), { recursive: true });
  plantWorkflows(workflowsDir());
  host.allocateAsync = host.launchAsync = undefined;
  host.allocate = () => hostAddress(randomUUID());
  host.inspect = pane => states.get(pane)!;
  for (const [withWorkflow, end, direct] of [[false, false, true], [false, false], [true, false], [false, true], [true, true]]) {
    const task = `20261214-140810-${direct ? "direct" : withWorkflow ? "workflow" : "plain"}-${end ? "end" : "retry"}`;
    const round = roundDir(task);
    const cwd = join(home, "worktrees", "sample", task);
    mkdirSync(cwd, { recursive: true });
    mkdirSync(round, { recursive: true });
    const log = start(task, "Original request");
    const expo = { agent: "claude" as const, started: Date.now(), cwd: home, pid: 101, sessionId: randomUUID() };
    const source = createRecord({ origin: "launched", agent: expo.agent, harnessId: expo.sessionId, state: "live", run: { worktree: home, startedAt: expo.started, pid: expo.pid } }, { cause: "expo", by: "window" });
    const file = transcriptFile(expo.sessionId, home);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, "{}\n");
    writeFileSync(join(round, "accepted.md"), "Original request\n");
    if (!direct) writeFileSync(join(round, "expo.json"), JSON.stringify(expo));
    if (withWorkflow) workflow.create(round, log, snapshot("bug"));
    const launches: string[][] = [];
    const sessions: Session[] = [];
    const io: Runtime = {
      sessions: () => sessions, backend: () => "session-host", validate: path => path,
      tmux: () => assert.fail(), received: () => assert.fail(), cont: () => assert.fail(),
      inPane: () => "running", sleep: async () => {}, timeout: 0,
    };
    host.launch = (address, tree, argv) => {
      launches.push(argv);
      assert.equal(cwd, tree);
      if (launches.length === 1) {
        states.set(address, { phase: "outcome-unknown" });
        throw new Error("Could not confirm launch");
      }
      assert.ok(!existsSync(join(round, "worktree")), "not published before readiness");
      const state = { phase: "ready" as const, pid: 201, ready: true };
      states.set(address, state);
      const sessionId = argv[0] === "pi" ? randomUUID() : argv[argv.indexOf("--session-id") + 1];
      sessions.push({ agent: argv[0], sessionId, pid: state.pid, cwd, worktree: task, address, status: "busy", host: state } as Session);
      return state;
    };
    const result = direct ? await startDirectSession(round, { cwd, agent: "pi", flags: ["--model", "sample", "--thinking", "high"] }, io) : await startSession(round, expoIdentity(expo), { cwd: () => cwd, agent: "pi", flags: ["--model", "sample", "--thinking", "high"] }, io);
    assert.ok(!result.ok && result.why.includes("Could not confirm launch"));
    const old = recordsAt(cwd)[0];
    const pane = old.run.pane!;
    assert.deepEqual(scan().gone, [], "a pending first launch is not a lost conversation");
    assert.equal((await retryFirstLaunch(task, old.id, io)).ok, false, "routing is still in progress");
    writeFileSync(join(round, "handoff-failed"), "Could not confirm launch\n");
    markUnrouted(round, "exited");
    const failure = readFileSync(join(round, "failed.md"), "utf8");
    changeState(source.id, "ended", { cause: "expo stopped", by: "window" });
    const failed = scan();
    assert.deepEqual(failed.gone, []);
    assert.equal(failed.firstLaunches?.[0]?.record, old.id);
    assert.match(plainText(failed), new RegExp(`passe task retry ${task}`));
    assert.ok(gatherSessions(failed).some(s => s.task === task && s.state === "unconfirmed"));
    const reported = new Map<string, FirstLaunch>();
    const [card] = firstLaunchUpdates(failed.firstLaunches!, reported);
    assert.equal(card.action, "Retry");
    assert.equal(card.secondaryAction, "End without retry");
    assert.equal(card.actionRecord, old.id);
    assert.deepEqual(firstLaunchUpdates(failed.firstLaunches!, reported), []);
    const retry = () => retryFirstLaunch(task, old.id, io);
    const resolve = (record = old.id) => end ? endFirstLaunch(task, record, io) : retryFirstLaunch(task, record, io);
    const before = workflow.read(round);
    let seals = 0;
    host.sealLaunch = address => {
      seals++;
      assert.equal(address, pane);
      assert.ok(existsSync(join(round, withWorkflow ? "workflow.lock" : "launch.lock")));
      return states.get(pane)!;
    };
    assert.equal((await resolve("stale")).ok, false);
    const unlock = withWorkflow ? workflow.lockRound(round) : lockFolder(round, "launch.lock", "a task launch");
    try { assert.equal((await resolve()).ok, false); }
    finally { unlock(); }
    if (before) {
      const blocks = new Map<string, Block>();
      const attempts = new Map<string, FirstLaunch>();
      const activity = (run: workflow.Run) => workflowActivityUpdates([run], failed.firstLaunches!, blocks, attempts, path => path);
      const combined = activity(before);
      assert.deepEqual(combined.map(item => item.title), ["First launch not confirmed"]);
      assert.equal(combined[0].action, "Retry");
      assert.equal(combined[0].secondaryAction, "End without retry");
      assert.equal(combined[0].exclusiveAction, true);
      assert.equal(combined[0].error, `successor:${pane}`);
      assert.ok(combined[0].detail?.includes(before.why!));
      assert.ok(combined[0].detail?.includes(failed.firstLaunches![0].detail));
      assert.deepEqual(activity(before), []);
      const other = { ...before, pending: { ...before.pending!, target: hostAddress(randomUUID()) } };
      assert.equal(activity(other)[0].title, "Workflow blocked", "a different target in this round remains visible");
      workflow.persist(other);
      assert.equal((await resolve()).ok, false);
      workflow.persist(before);
      assert.equal(activity(before)[0].gone, true, "withdraw an existing duplicate without posting success");
      assert.deepEqual(activity(before), []);
      const ready = activity({ ...before, pending: { ...before.pending!, ready: true } });
      assert.deepEqual(ready.map(item => [item.id, item.title, item.action]), [[combined[0].id, "Workflow blocked", undefined]]);
      assert.equal(attempts.size, 0, "a ready successor withdraws the first launch action");
      assert.deepEqual(activity(before), combined, "the same card can regain its guarded retry");
    }
    start("different", "Another task");
    claim(cwd, "different");
    assert.equal((await resolve()).ok, false);
    claim(cwd, task);
    writeFileSync(join(recordDir(old.id), "report.json"), JSON.stringify({ at: Date.now() }));
    assert.equal((await resolve()).ok, false, "a reported session cannot be replaced");
    assert.ok(scan().gone.some(row => row.sessionId === old.id));
    rmSync(join(recordDir(old.id), "report.json"));
    sessions.push({ cwd } as Session);
    assert.equal((await resolve()).ok, false, "another session in the same folder blocks recovery");
    sessions.pop();
    assert.equal(seals, 0);
    for (const phase of ["unknown-run", "outcome-unknown", "started", "ready", "stopping", "ended"] as const) {
      states.set(pane, { phase });
      assert.equal((await resolve()).ok, false, phase);
    }
    for (const evidence of [{ ready: true }, { pid: 123 }]) {
      states.set(pane, { phase: "launch-error", ...evidence });
      assert.equal((await resolve()).ok, false);
    }
    assert.equal(seals, 8);
    assert.ok(!existsSync(join(round, "ended.md")));
    assert.equal(readFileSync(join(round, "failed.md"), "utf8"), failure, "a refused retry keeps the failure");
    assert.equal(readFileSync(join(round, "handoff-failed"), "utf8"), "Could not confirm launch\n", "a refused retry keeps the handoff error");
    assert.ok(!existsSync(join(round, "retried")));
    assert.equal(launches.length, 1);
    assert.deepEqual(workflow.read(round), before, "refusal leaves the pending handoff intact");
    states.set(pane, { phase: "outcome-unknown" });
    host.sealLaunch = address => {
      assert.equal(address, pane);
      assert.ok(existsSync(join(round, withWorkflow ? "workflow.lock" : "launch.lock")));
      const state = { phase: "launch-error" as const, reason: "Interrupted" };
      states.set(pane, state);
      return state;
    };
    if (end) {
      if (before) {
        states.set(pane, { phase: "launch-error" });
        checkRecords({ ...machine, line: scan() });
        assert.equal(readRecord(old.id)?.state, "ended");
      }
      const result = endFirstLaunch(task, old.id, io);
      assert.ok(result.ok, JSON.stringify(result));
      assert.equal(readRecord(old.id)?.state, "ended");
      assert.equal(readRecord(old.id)?.run.hostExit?.phase, "launch-error");
      assert.ok(existsSync(join(round, "ended.md")));
      assert.ok(!existsSync(join(round, "failed.md")));
      assert.ok(!existsSync(join(round, "worktree")));
      assert.ok(existsSync(cwd));
      assert.equal(scan().firstLaunches, undefined);
      assert.deepEqual(scan().gone, []);
      assert.equal(firstLaunchUpdates([], reported)[0]?.gone, true);
      if (before) {
        const closed = workflow.read(round)!;
        assert.equal(closed.status, "completed");
        assert.deepEqual(closed.completed, []);
        assert.deepEqual(closed.skipped, before.phases.map(p => p.name));
        assert.equal(closed.owner, undefined);
        assert.equal(closed.pending, undefined);
        assert.equal(closed.why, undefined);
        assert.equal(retryWorkflow(round, io).ok, false);
        assert.deepEqual(await tickWorkflows([], io, () => true, [before]), []);
        assert.deepEqual(workflow.read(round), closed);
      }
      const fresh = await startSession(round, expoIdentity(expo), { cwd: () => assert.fail("a closed task cannot create a worktree"), agent: "pi" }, io);
      assert.ok(!fresh.ok && fresh.why.includes("ended"));
      writeFileSync(join(round, "failed.md"), "stale error");
      assert.equal((await retry()).ok, false);
      assert.equal(endFirstLaunch(task, old.id, io).ok, false);
      assert.equal(scan().firstLaunches, undefined);
      assert.equal(launches.length, 1, "ending and clearing the failure never launch a replacement");
      continue;
    }
    const [recovered, duplicate] = await Promise.all([retry(), retry()]);
    assert.ok(recovered.ok, JSON.stringify(recovered));
    assert.equal(duplicate.ok, false);
    assert.equal((await retry()).ok, false);
    assert.equal(launches.length, 2);
    assert.equal(launches[1][0], launches[0][0]);
    assert.deepEqual(launches[1].slice(launches[1].indexOf("--model"), -1), launches[0].slice(launches[0].indexOf("--model"), -1));
    assert.ok(launches[1].at(-1)?.includes(log));
    assert.ok(launches[1].at(-1)?.includes(join(round, "accepted.md")));
    assert.equal(readFileSync(join(round, "worktree"), "utf8").trim(), cwd);
    assert.equal(readFileSync(join(round, "session"), "utf8").trim(), sessions[0].address);
    assert.ok(!existsSync(join(round, "failed.md")), "a ready retry clears the failure");
    assert.ok(!existsSync(join(round, "handoff-failed")), "a ready retry clears the handoff error");
    assert.equal(readFileSync(join(round, "retried", "failed.md"), "utf8"), failure);
    assert.equal(readFileSync(join(round, "retried", "handoff-failed"), "utf8"), "Could not confirm launch\n");
    if (withWorkflow) {
      assert.equal(workflow.read(round)?.status, "running");
      assert.equal(workflow.read(round)?.owner?.sessionId, sessions[0].sessionId);
      assert.equal(launches[1].at(-1), before?.pending?.prompt);
    }
    checkRecords({ ...machine, line: scan() });
    assert.deepEqual(scan().gone, [], "the failed attempt does not reappear after settlement");
    assert.equal(scan().firstLaunches, undefined);
    assert.equal(firstLaunchUpdates([], reported)[0]?.gone, true);
  }
  for (const direct of [true, false]) {
    const task = direct ? "20261229-133206-direct-late" : "20261229-133205-quota-after-session-start";
    const round = roundDir(task);
    const cwd = join(home, "worktrees", "sample", task);
    mkdirSync(cwd, { recursive: true });
    mkdirSync(round, { recursive: true });
    start(task, "Original request");
    const expo = { agent: "claude" as const, started: Date.now(), cwd: home, pid: 102, sessionId: randomUUID() };
    createRecord({ origin: "launched", agent: expo.agent, harnessId: expo.sessionId, state: "live", run: { worktree: home, startedAt: expo.started, pid: expo.pid } }, { cause: "expo", by: "window" });
    const file = transcriptFile(expo.sessionId, home);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, "{}\n");
    writeFileSync(join(round, "accepted.md"), "Original request\n");
    if (!direct) writeFileSync(join(round, "expo.json"), JSON.stringify(expo));
    const started: HostState = { phase: "started", ready: false, pid: 301 };
    let launches = 0;
    host.launch = address => {
      launches++;
      states.set(address, started);
      const record = recordsAt(cwd)[0];
      writeFileSync(join(recordDir(record.id), "report.json"), JSON.stringify({ at: Date.now(), harnessId: record.harnessId, event: "SessionStart", ended: false }));
      return started;
    };
    const io: Runtime = {
      sessions: () => scan().sessions, backend: () => "session-host", validate: path => path,
      tmux: () => assert.fail(), received: () => assert.fail(), cont: () => assert.fail(),
      inPane: () => "running", sleep: async () => {}, timeout: 0,
    };
    const result = direct ? await startDirectSession(round, { cwd, agent: "claude" }, io) : await startSession(round, expoIdentity(expo), { cwd: () => cwd, agent: "claude" }, io);
    assert.ok(!result.ok && result.why.includes("started · readiness not reported"), JSON.stringify(result));
    writeFileSync(join(round, "handoff-failed"), "readiness not reported\n");
    const record = recordsAt(cwd)[0];
    const pane = record.run.pane!;
    const none = new Set<string>();
    assert.equal(launchStillRunning(round, allRecords(), scan().hostFacts ?? {})?.record, record.id, "a working agent is not unassigned");
    assert.equal(launchStillRunning(round, allRecords(), { [record.id]: { phase: "outcome-unknown" } }), undefined);
    assert.equal(launchStillRunning(round, allRecords(), { [record.id]: { phase: "ended", ready: false } }), undefined);
    assert.deepEqual(lateLaunches(scan().sessions, none), [], "an unconfirmed session gets no route");
    assert.equal(routeLateLaunch(task, record.id, io).ok, false);
    assert.ok(!existsSync(join(round, "worktree")));

    markUnrouted(round, "failed");
    states.set(pane, { ...started, phase: "ready", ready: true });
    checkRecords({ ...machine, line: scan() });
    assert.equal(readRecord(record.id)?.state, "live");
    assert.deepEqual(lateLaunches(scan().sessions, none), [{ round, task, record: record.id }]);
    assert.equal(routeLateLaunch(task, "stale", io).ok, false);
    const unlock = lockFolder(round, "launch.lock", "a task launch");
    try { assert.equal(routeLateLaunch(task, record.id, io).ok, false, "a launch in progress keeps the round"); }
    finally { unlock(); }
    states.set(pane, { phase: "ready", ready: true, pid: 302 });
    assert.equal(routeLateLaunch(task, record.id, io).ok, false, "another process is not the verified run");
    states.set(pane, { ...started, phase: "ready", ready: true });
    assert.ok(!existsSync(join(round, "worktree")));

    const routed = routeLateLaunch(task, record.id, io);
    assert.ok(routed.ok, JSON.stringify(routed));
    assert.equal(readFileSync(join(round, "worktree"), "utf8").trim(), cwd);
    assert.equal(readFileSync(join(round, "session"), "utf8").trim(), pane);
    for (const name of ["failed.md", "handoff-failed"]) {
      assert.ok(!existsSync(join(round, name)));
      assert.ok(existsSync(join(round, "retried", name)));
    }
    assert.deepEqual(lateLaunches(scan().sessions, new Set([round])), []);
    assert.equal(launchStillRunning(round, allRecords(), scan().hostFacts ?? {}), undefined);
    assert.equal(routeLateLaunch(task, record.id, io).ok, false, "a route is recorded once");
    assert.equal(launches, 1);
  }
} finally {
  Object.assign(host, original);
  rmSync(home, { recursive: true, force: true });
}
console.log("ok interrupted first launches retry once or end without retry only after host confirmation");
console.log("ok a launch whose readiness was saved late is held while it runs and routed once");
