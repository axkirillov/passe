import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import "./fixture-workflow-host.ts";
import "./fixture-catalog.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fixturePidsFile, stopFixtureProcesses } from "./fixture-processes.ts";

let realTmux = "";
try {
  realTmux = execFileSync("which", ["tmux"], { encoding: "utf8" }).trim();
} catch {
  console.log("SKIP lifecycle integration: tmux is required");
  process.exit(0);
}
const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-integration-")));
const socket = `passe-test-${process.pid}`;
process.env.RELAY_QUEUE_DIR = join(home, "queue");
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi", "tmux");
const { installSessionPlugins } = await import("./fixture-session-plugins.ts");
installSessionPlugins();
process.env.PASSE_TEST_DATA = home;
process.env.PASSE_TMUX = join(home, "tmux");
const agentFile = join(home, "agent.cjs");
const bin = join(home, "bin");
writeFileSync(agentFile, `
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {randomUUID} = require('node:crypto');
const agent = process.argv[2];
const sid = randomUUID();
process.title = agent + ' --session-id ' + sid;
const home = process.env.PASSE_TEST_DATA;
fs.appendFileSync(${JSON.stringify(fixturePidsFile(home))}, process.pid + '\\n');
const cwd = process.cwd();
const valued = new Set(['--session-id', '--resume', '--session', '--plugin-dir', '--settings', '-e', '--model', '--effort', '--thinking', '--provider']);
const given = process.argv.slice(3);
const args = [];
let prompt;
for (let i = 0; i < given.length; i++) {
  if (valued.has(given[i])) args.push(given[i], given[++i]);
  else if (given[i].startsWith('-')) args.push(given[i]);
  else prompt = given[i];
}
if (fs.existsSync(path.join(home, 'drop-prompt'))) prompt = undefined;
const resumed = args.includes('--session') ? args[args.indexOf('--session') + 1] : undefined;
fs.appendFileSync(path.join(home, 'launches.jsonl'), JSON.stringify({agent, args, prompt})+'\\n');
const target = execFileSync(process.env.PASSE_TMUX, ['display-message', '-p', '-t', process.env.TMUX_PANE, '#{session_name}:#{window_id}.#{pane_id}'], {encoding:'utf8'}).trim();
const record = {pid:process.pid, sessionId:sid, cwd, tmux:target, kind:'interactive', status:'busy', statusUpdatedAt:Date.now()};
const store = agent === 'claude' ? path.join(home, 'projects', cwd.replace(/[^A-Za-z0-9-]/g, '-')) : path.join(home, 'pi-sessions', 'fixture');
fs.mkdirSync(store, {recursive:true});
const transcript = agent === 'pi' && resumed ? resumed : path.join(store, sid + '.jsonl');
fs.mkdirSync(path.dirname(transcript), {recursive:true});
const entries = agent === 'pi' ? [{type:'session', id:sid, cwd, timestamp:new Date().toISOString()}] : [];
entries.push({type:agent === 'pi' ? 'message' : 'user', id:'ask', parentId:null, message:{role:'user',content:prompt || 'fixture'}});
fs.writeFileSync(transcript, entries.map(e=>JSON.stringify(e)).join('\\n')+'\\n');
if (agent === 'claude') {
  fs.mkdirSync(path.join(home, 'sessions'), {recursive:true});
  fs.writeFileSync(path.join(home, 'sessions', process.pid+'.json'), JSON.stringify(record));
}
if (process.env.PASSE_FIXTURE_READY) execFileSync(process.env.PASSE_TMUX, ['wait-for', '-S', process.env.PASSE_FIXTURE_READY]);
setInterval(()=>{}, 1000);
`);
mkdirSync(bin);
for (const agent of ["claude", "pi"]) {
  writeFileSync(join(bin, agent), `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(agentFile)} ${agent} "$@"\n`, { mode: 0o755 });
}
writeFileSync(process.env.PASSE_TMUX, `#!/usr/bin/env python3
import os, sys, shlex
args = sys.argv[1:]
if args[:1] == ['-u']:
    args = args[1:]
if args and args[0] in ('new-session', 'new-window'):
    args[-1] = 'export PATH=' + shlex.quote(${JSON.stringify(bin)}) + ':"$PATH"; ' + args[-1]
os.execv(${JSON.stringify(realTmux)}, [${JSON.stringify(realTmux)}, '-f', '/dev/null', '-L',${JSON.stringify(socket)}] + args)
`, { mode: 0o755 });
const { createWorktree, git, requireWorktree } = await import("./worktree.ts");
const { agentInPane, handoffSession, openSession, receivedPrompt, resume, tickWorkflows } = await import("./lifecycle.ts");
const { tmux } = await import("./fixture-tmux.ts");
const { scan, stale } = await import("./line.ts");
const { launchedInPane } = await import("./fixture-records.ts");
const { openSnoozeCard } = await import("./fixture-snooze-card.ts");
const { keyOf, read: parkingRecord } = await import("./parked.ts");
const { runSessionCli } = await import("./session-cli.ts");
const { loadPlugins } = await import("./plugins.ts");
const { beginLeaving, readRecord } = await import("./session-record.ts");
const { writeAsk } = await import("./ask.ts");
const { doneTarget } = await import("./done-target.ts");
const { open: logFor, start: startLog } = await import("./log.ts");
const W = await import("../plugins/workflows/workflow-run.ts");
const { snapshot } = await import("../plugins/workflows/workflow.ts");
const { piTrustFile } = await import("../plugins/pi/paths.ts");
const { roundDir, workflowsDir } = await import("./paths.ts");
const { plantWorkflows } = await import("./fixture-workflows.ts");
mkdirSync(workflowsDir(), { recursive: true });
plantWorkflows(workflowsDir());
const { nameOf, rename } = await import("./rename.ts");
const repo = join(home, "repo");
const central = join(home, "worktrees");
mkdirSync(repo);
git(repo, "init", "-b", "main");
git(repo, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "--allow-empty", "-m", "initial");
const claudeConfig = join(home, "claude.json");
writeFileSync(claudeConfig, JSON.stringify({ projects: {} }, null, 2));
const io = {
  tmux, backend: () => "tmux" as const, received: receivedPrompt, validate: (cwd: string) => requireWorktree(cwd, central), cont: resume, inPane: agentInPane, timeout: 10_000,
  sessions: () => { stale(); return scan().sessions; }, sleep: () => new Promise<void>((done) => setTimeout(done, 100)),
};
try {
  const first = createWorktree(repo, "source", central);
  const second = createWorktree(repo, "successor", central);
  const opened = await openSession({ cwd: first, agent: "claude", log: logFor(first), message: "original task" }, io);
  if (!opened.ok) throw new Error(opened.why);
  assert.equal(receivedPrompt(opened.session, "original task"), true);
  const trusted = JSON.parse(readFileSync(claudeConfig, "utf8")).projects;
  assert.equal(trusted[repo]?.hasTrustDialogAccepted, true, "a Claude launch trusts the worktree's main checkout");
  assert.equal(trusted[first], undefined, "the worktree itself is never keyed");
  rename(first, "the flaky test hunt");
  assert.equal(io.sessions().find((s) => s.cwd === first)?.named, "the flaky test hunt", "a named tree names its row");
  const owner = io.sessions().find(s => s.pid === opened.session.pid)!;
  const doneFile = writeAsk("done", owner, "The change is ready.");
  const { enterCard } = await import("./cards.ts");
  const { requestSource } = await import("./request-source.ts");
  const { readUserQueue } = await import("./user-queue.ts");
  assert.equal(requestSource(), undefined);
  const leaveCard = enterCard(doneFile, "http://127.0.0.1:23456/", first, owner.recordId);
  assert.deepEqual((await readUserQueue()).map(one => one.source), [doneFile]);
  assert.ok(beginLeaving(owner.recordId!, { intent: "move", by: "window", within: 60_000 }, { cause: "move", by: "window" }).ok);
  const moving = io.sessions().find(s => s.pid === owner.pid)!;
  assert.ok(moving.request?.onlyDoneAsk);
  const handed = await handoffSession(moving, { cwd: second, agent: "pi" }, io);
  if (!handed.ok) throw new Error(handed.why);
  assert.equal(nameOf(second), "the flaky test hunt", "a move to another worktree carries the name");
  assert.deepEqual(JSON.parse(readFileSync(piTrustFile(), "utf8")), { [second]: true }, "a pi launch trusts the worktree itself");
  assert.throws(() => tmux(["has-session", "-t", "=source"]));
  const current = io.sessions().find((s) => s.cwd === second)!;
  assert.equal(current?.named, "the flaky test hunt", "so the session keeps its name through the move");
  assert.equal(current?.agent, "pi");
  assert.deepEqual(doneTarget(owner.sessionId, owner.recordId, [current]), { kind: "successor", session: current });
  leaveCard();
  assert.deepEqual(await readUserQueue(), []);
  assert.equal(current?.status === "starting", false);
  const sameHarness = await handoffSession(current, {}, io);
  if (!sameHarness.ok) throw new Error(sameHarness.why);
  const after = io.sessions().filter((s) => s.cwd === second);
  assert.equal(after.length, 1);
  assert.notEqual(after[0].sessionId, current.sessionId);
  assert.notEqual(after[0].pid, current.pid);
  const roundId = "20260914-150000-eight-real-phases";
  const round = roundDir(roundId);
  mkdirSync(round, { recursive: true });
  writeFileSync(join(round, "accepted.md"), "test the workflow\n");
  const run = W.create(round, startLog(roundId, "test the workflow"), snapshot("bug"));
  run.owner = W.identity(after[0]); W.persist(run);
  const research = await handoffSession(after[0], { cwd: second }, io);
  if (!research.ok) throw new Error(research.why);
  for (let i = 0; i < 8; i++) {
    const state = W.read(round)!;
    assert.equal(state.index, i);
    const current = io.sessions().find((s) => W.matches(s, state.owner))!;
    assert.ok(current);
    const launch = readFileSync(join(home, "launches.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)).at(-1)!;
    assert.equal(launch.agent, i === 1 || i === 3 || i === 6 ? "pi" : "claude");
    assert.equal(launch.args.some((arg: string) => arg.startsWith("--disallowed-tools")), false);
    assert.deepEqual(launch.args.slice(-4), ["--model", state.phases[i].model, current.agent === "pi" ? "--thinking" : "--effort", state.phases[i].effort]);
    assert.match(launch.prompt, /passe phase done --message/);
    writeFileSync(W.latch(state), "");
    const turnEnded = io.sessions().map((s) => W.matches(s, state.owner) ? { ...s, status: "idle" as const } : s);
    const results = await tickWorkflows(turnEnded, io);
    assert.ok(results.every((r) => r.ok), JSON.stringify(results));
  }
  assert.equal(W.read(round)!.status, "completed");
  const final = io.sessions().find((s) => W.matches(s, W.read(round)!.owner))!;
  assert.ok(final);
  console.log("real workflow: all eight fresh agents received their argv settings, goal and completion path; final session retained");
  const wakeYear = new Date().getFullYear() + 1;
  const wake = new Date(wakeYear, 0, 15, 9, 37).getTime();
  const plugins = await loadPlugins();
  for (const action of ["card", "schedule", "park"] as const) {
    const tree = createWorktree(repo, `handoff-${action}`, central);
    const opened = await openSession({ cwd: tree, agent: "claude", message: "parking fixture" }, io);
    if (!opened.ok) throw new Error(opened.why);
    const source = io.sessions().find(s => s.sessionId === opened.session.sessionId)!;
    const submit = action === "card" ? await openSnoozeCard(source, io.sessions) : undefined;
    const cliArgs = action === "park" ? ["park", source.worktree] : ["schedule", source.worktree, "--at", `${wakeYear}-01-15 09:37`];
    const neighborName = `neighbor-${action}`;
    let command: Promise<number> | undefined;
    const handed = await handoffSession(source, {}, { ...io, cont(pid) {
      assert.equal(io.sessions().filter(s => s.cwd === tree).length, 2, "the named command sees both sides of the handoff");
      if (!submit) {
        command = runSessionCli(cliArgs, plugins);
        assert.equal(parkingRecord(keyOf(tree)), undefined, "wait for retirement before asking either pane to stop");
      }
      tmux(["new-session", "-d", "-s", neighborName, "-c", tree, `exec env PASSE_FIXTURE_READY=${neighborName} claude`]);
      tmux(["wait-for", neighborName]);
      launchedInPane(tmux(["display-message", "-p", "-t", neighborName, "#{session_name}:#{window_id}.#{pane_id}"]), tree);
      io.cont(pid);
    } });
    assert.ok(handed.ok, JSON.stringify(handed));
    const remaining = io.sessions().filter(s => s.cwd === tree);
    const neighbor = remaining.find(s => s.address?.startsWith(`${neighborName}:`));
    const handedTo = readRecord(source.recordId!)?.handedToHarness;
    const successor = remaining.find(s => s.sessionId === handedTo);
    assert.equal(remaining.length, 2);
    assert.ok(neighbor?.address && successor?.address);
    assert.notEqual(successor.sessionId, source.sessionId);
    assert.notEqual(successor.sessionId, neighbor.sessionId);
    if (submit) {
      assert.equal(await runSessionCli(cliArgs), 1, "a shared folder alone cannot identify a named schedule target");
      assert.equal(await runSessionCli(["park", tree]), 1, "even a full path cannot distinguish unrelated sessions");
      assert.equal(parkingRecord(keyOf(tree)), undefined);
      await submit(wake);
    } else {
      assert.equal(await command, 0);
    }
    const record = parkingRecord(keyOf(tree));
    assert.equal(record?.sessionId, successor.sessionId);
    assert.deepEqual(record?.wake, action === "park" ? undefined : { at: wake });
    const screen = (address: string) => tmux(["capture-pane", "-p", "-J", "-S", "-", "-t", address]);
    assert.match(screen(successor.address), action === "park" ? /This session is being parked/ : /This session is being snoozed/);
    assert.doesNotMatch(screen(neighbor.address), /This session is being (parked|snoozed)/);
    assert.equal(io.sessions().find(s => s.sessionId === neighbor.sessionId)?.parking, false);
    if (action === "park") {
      tmux(["kill-session", "-t", "=" + neighborName]);
      const { parkCaller, settleParking } = await import("./parking.ts");
      assert.ok(parkCaller(successor, "Resume this work from the saved handoff.").ok);
      const results = await settleParking({ sessions: io.sessions() });
      assert.ok(results.some(result => result.ok && result.note.includes(successor.worktree)), JSON.stringify(results));
      assert.equal(readRecord(successor.recordId!)?.state, "parked");
      assert.equal(io.sessions().some(row => row.sessionId === successor.sessionId), false);
      assert.equal(requestSource(), undefined);
    }
    console.log(`ok   ${action} across a handoff: only the confirmed successor received the request`);
  }
  const failedTree = createWorktree(repo, "failed", central);
  writeFileSync(join(home, "drop-prompt"), "");
  const failure = await handoffSession(final, { cwd: failedTree }, { ...io, timeout: 1_000 });
  assert.equal(failure.ok, false);
  assert.ok(io.sessions().some((s) => s.pid === final.pid && s.sessionId === final.sessionId));
  console.log("real isolated tmux: cross-harness and same-harness handoffs preserve identity; missing context keeps source alive");
} finally {
  try {
    await stopFixtureProcesses(home);
  } finally {
    try { execFileSync(realTmux, ["-L", socket, "kill-server"], { stdio: "ignore" }); } catch {}
    rmSync(home, { recursive: true, force: true });
  }
}
