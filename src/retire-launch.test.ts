import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import "./fixture-workflow-host.ts";
import "./fixture-catalog.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { workflowActivityUpdates, type Block } from "../plugins/workflows/blocked-workflows.ts";
import { saveFirstTarget } from "./first-launch.ts";
import { slug } from "./about.ts";
import { passConfigFile } from "./passe-config.ts";
import { expoIdentity } from "./expo.ts";
import { plantWorkflows } from "./fixture-workflows.ts";
import { retireFirstLaunch, retryFirstLaunch, type Runtime } from "./lifecycle.ts";
import { lineOf, plainText, type Session } from "./line.ts";
import { claim, claimed, start } from "./log.ts";
import { adapterFor } from "./multiplexer-plugins.ts";
import { logAtDir, roundDir, workflowsDir } from "./paths.ts";
import { readRoundInventory } from "./round-inventory.ts";
import { hostAddress, type HostState } from "./session-host.ts";
import { changeState, createRecord, recordDir } from "./session-record.ts";

import { snapshot } from "../plugins/workflows/workflow.ts";
import * as workflow from "../plugins/workflows/workflow-run.ts";
import { createWorktree, git, requireWorktree } from "./worktree.ts";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-retire-")));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi", "session-host");
const host = adapterFor("session-host");
assert.ok(host.kind === "run");
const original = { ...host };
const task = "20261214-140810-original";
const replacement = "20261214-141000-replacement";
const request = "Check the queue";
const round = roundDir(task);
const later = roundDir(replacement);
const main = join(home, "sample");
const root = join(home, "trees");
const sessions: Session[] = [];
const io: Runtime = {
  sessions: () => sessions, backend: () => "session-host", validate: path => requireWorktree(path, root),
  tmux: () => assert.fail(), received: () => assert.fail(), cont: () => assert.fail(),
  inPane: () => "running", sleep: async () => {}, timeout: 0,
};
try {
  mkdirSync(workflowsDir(), { recursive: true });
  plantWorkflows(workflowsDir());
  git(home, "init", "-b", "main", main);
  const who = ["-c", "user.name=Test", "-c", "user.email=test@example.invalid"];
  git(main, ...who, "commit", "--allow-empty", "-m", "seed");
  writeFileSync(passConfigFile(), JSON.stringify({ worktreeBranchPrefix: "try/" }));
  const cwd = createWorktree(main, "original", root);
  for (const dir of [round, later]) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "accepted.md"), request);
  }
  const run = workflow.create(round, start(task, request), snapshot("bug"));
  const other = workflow.create(later, start(replacement, request), snapshot("bug"));
  const expo = { agent: "claude" as const, started: Date.now(), cwd: home, pid: 101, sessionId: randomUUID() };
  writeFileSync(join(round, "expo.json"), JSON.stringify(expo));
  writeFileSync(join(round, "failed.md"), "Launch failed");
  const entry = { cause: "fixture", by: "window" as const };
  const source = createRecord({ origin: "launched", agent: expo.agent, harnessId: expo.sessionId, run: { worktree: home, startedAt: expo.started } }, entry);
  changeState(source.id, "ended", entry);
  const address = hostAddress(randomUUID());
  run.owner = expoIdentity(expo);
  workflow.prepare(run, run.owner, cwd, false, "Prompt");
  workflow.targeted(run, address);
  workflow.block(run, "Failed to confirm launch");
  const exit: HostState = { phase: "ended", ready: false, exitCode: 1, pid: 4321 };
  const transcript = join(home, "agent.jsonl");
  const record = createRecord({ origin: "launched", agent: "claude", task, transcript, previous: source.id, run: { worktree: cwd, startedAt: Date.now(), pane: address, hostExit: exit } }, entry);
  changeState(record.id, "ended", entry);
  saveFirstTarget(round, cwd, address, record.id);
  writeFileSync(passConfigFile(), JSON.stringify({ worktreeBranchPrefix: "changed/" }));
  claim(cwd, task);
  const scan = () => lineOf({ processes: { parents: new Map(), args: new Map() }, panes: { live: new Set<string>(), panes: [] }, args: [] });
  const first = scan().firstLaunches![0];
  assert.equal(first.exited, true);
  assert.deepEqual(scan().gone, []);
  assert.doesNotMatch(plainText(scan()), /passe task retry/);
  const reported = new Map();
  const blocked = new Map<string, Block>();
  const updates = async () => {
    const inventory = await readRoundInventory();
    return workflowActivityUpdates(inventory.workflows as workflow.Run[], scan().firstLaunches ?? [], blocked, reported, path => path, inventory.replacements);
  };
  assert.deepEqual((await updates()).map(update => update.action), [undefined]);
  const retire = () => retireFirstLaunch(first, replacement, io);
  host.inspect = () => exit;
  host.sealLaunch = () => assert.fail("an exited agent must not be sealed or retried");
  assert.equal((await retryFirstLaunch(task, record.id, io)).ok, false);
  assert.equal(retire().ok, false, "replacement still routing");
  other.status = "completed";
  other.skipped = other.phases.map(p => p.name);
  workflow.persist(other);
  assert.equal(retire().ok, false, "a skipped workflow is not a replacement");
  assert.deepEqual(await updates(), []);
  delete other.skipped;
  other.completed = other.phases.map(p => p.name);
  workflow.persist(other);
  writeFileSync(join(later, "accepted.md"), "Different work");
  assert.equal(retire().ok, false);
  assert.deepEqual(await updates(), []);
  writeFileSync(join(later, "accepted.md"), request);
  assert.deepEqual((await updates()).map(update => update.action), ["Retire"]);
  assert.deepEqual(await updates(), []);
  const unlock = workflow.lockRound(later);
  try { assert.equal(retire().ok, false, "a changing replacement cannot authorize retirement"); }
  finally { unlock(); }
  assert.equal(retireFirstLaunch({ ...first, pane: hostAddress(randomUUID()) }, replacement, io).ok, false);
  assert.equal(retireFirstLaunch({ ...first, record: source.id }, replacement, io).ok, false);
  writeFileSync(transcript, "{}");
  assert.equal(retire().ok, false);
  rmSync(transcript);
  for (const state of [{ phase: "ended" }, { phase: "ended", ready: true }, { phase: "outcome-unknown" }] as HostState[]) {
    host.inspect = () => state;
    assert.equal(retire().ok, false);
  }
  host.inspect = () => exit;
  sessions.push({ cwd } as Session);
  assert.equal(retire().ok, false);
  sessions.pop();
  claim(cwd, replacement);
  assert.equal(retire().ok, false);
  claim(cwd, task);
  const report = join(recordDir(record.id), "report.json");
  writeFileSync(report, "{}");
  assert.equal(retire().ok, false);
  rmSync(report);
  writeFileSync(join(main, ".git/info/exclude"), "ignored\n");
  writeFileSync(join(cwd, "ignored"), "keep me");
  assert.equal(retire().ok, false);
  rmSync(join(cwd, "ignored"));
  git(cwd, ...who, "commit", "--allow-empty", "-m", "unique");
  assert.equal(retire().ok, false);
  git(main, "merge", "--ff-only", "try/original");
  const lock = join(main, ".git/refs/heads/try/original.lock");
  writeFileSync(lock, "");
  assert.equal(retire().ok, false, "a failed branch removal restores the checkout and metadata");
  rmSync(lock);
  assert.equal(git(cwd, "branch", "--show-current"), "try/original");
  assert.equal(claimed(cwd), task);
  assert.deepEqual(workflow.read(round), JSON.parse(JSON.stringify(run)));
  assert.equal(readFileSync(join(round, "failed.md"), "utf8"), "Launch failed");
  assert.ok(!existsSync(join(round, "superseded")));
  assert.ok(!existsSync(join(round, "ended.md")));
  rmSync(join(logAtDir(), slug(cwd)));
  const retired = retire();
  assert.ok(retired.ok, JSON.stringify(retired));
  assert.ok(existsSync(join(retired.trash, "passe-checkout", ".git")));
  assert.equal(claimed(cwd), undefined);
  assert.equal(workflow.read(round)?.status, "completed");
  assert.deepEqual(workflow.read(round)?.completed, []);
  assert.deepEqual(workflow.read(round)?.skipped, run.phases.map(p => p.name));
  assert.equal(workflow.read(round)?.pending, undefined);
  assert.equal(scan().firstLaunches, undefined);
  assert.equal(workflow.read(later)?.status, "completed");
  assert.match(readFileSync(join(round, "ended.md"), "utf8"), new RegExp(replacement));
  assert.ok(existsSync(join(round, "superseded", "workflow-state.json")));
  assert.deepEqual((await updates()).map(update => update.gone), [true]);
  assert.equal(retire().ok, false);
  assert.equal(createWorktree(main, "original", root), cwd);
} finally {
  Object.assign(host, original);
  rmSync(home, { recursive: true, force: true });
}
