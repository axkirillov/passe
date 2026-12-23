import "./fixture-workflow-host.ts";
import "./fixture-catalog.ts";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { recordRow, scan, type Session } from "./line.ts";
import { endPhase, handoffSession, openSession, retryWorkflow, tickWorkflows, transcriptOf, type Runtime } from "./lifecycle.ts";
import { attachHost, inspectHost, inspectHosts, stopHost } from "./session-host.ts";
import { pasteLater } from "./send.ts";
import { archiveCaller, archiveMessage, close, settleArchiving } from "./archive.ts";
import { binned } from "./archived.ts";
import { checked, keyOf, notePath, read as readPark } from "./parked.ts";
import { parkCaller, retryWake, settleParking } from "./parking.ts";
import { wakeAsParked as wake } from "./parking.ts";
import { wakeUpdates } from "./wake-launch.ts";
import { recoverGuest } from "./guest-recovery.ts";
import { restartHosted } from "./hosted-restart.ts";
import { beginStep } from "./record-steps.ts";
import { allRecords, createRecord, guestRestarted, observeGuestBoot, readRecord, updateRecord } from "./session-record.ts";
import { checkRecords } from "./record-check.ts";
import { start, claim } from "./log.ts";
import { roundDir, taskHome, workflowsDir } from "./paths.ts";
import { useWorkflowsPlugin, plantWorkflows } from "./fixture-workflows.ts";
import { installMachineFixture, machineFolders, placesUnder } from "./fixture-machines.ts";
import { installPlugins } from "./plugin-install.ts";
import { loadMultiplexers } from "./multiplexer-plugins.ts";
import { pluginsDir } from "./plugins.ts";
import { snapshot } from "../plugins/workflows/workflow.ts";
import * as workflows from "../plugins/workflows/workflow-run.ts";
import { windowLifecycle } from "./window-lifecycle.ts";
import { seedModels } from "./fixture-models.ts";

const interrupt = process.argv[2] === "interrupt";
const installed = join(homedir(), ".local/bin/passe-session-host");
if (!interrupt && !existsSync(installed) && !process.env.CI) {
  console.log("SKIP session-host contract: install the pinned host first");
  process.exit(0);
}
const root = interrupt ? process.env.HOME! : realpathSync(mkdtempSync(join(tmpdir(), "passe-host-contract-")));
process.env.HOME = root;
process.env.RELAY_QUEUE_DIR = join(root, "queue");
const guest = process.env.PASSE_CONTRACT_GUEST === "1";
const guestHome = join(root, "guest-home");
const guestRunner = join(root, "guest-runner");
const inside = join(root, "worktree");
const closeInside = join(root, "close-target");
const delayedInside = join(root, "delayed-turn");
const files = join(root, "mounted-files");
const cwd = guest ? join(files, inside) : inside;
const id = "20261209-100000-host-contract";
const round = roundDir(id);
const io: Runtime = {
  backend: () => "session-host", validate: path => path, sessions: () => {
    if (interrupt && workflows.read(round)?.retiring && !existsSync(join(round, "workflow.lock"))) process.exit(86);
    return scan().sessions;
  },
  tmux: () => assert.fail("host routed through tmux"), received: () => assert.fail("unexpected delivery receipt"),
  cont: () => assert.fail("host signalled by saved pid"), inPane: () => "running", sleep: () => delay(50), timeout: 10_000,
};

if (interrupt) {
  useWorkflowsPlugin();
  const result = await handoffSession(scan().sessions[0], {}, io);
  assert.fail(`did not interrupt at retirement: ${JSON.stringify(result)}`);
}

installPlugins(resolve("plugins"), ["session-host", "tmux"]);
if (guest) {
  mkdirSync(inside);
  const guestPath = [dirname(process.execPath), "/usr/bin", "/bin"].join(":");
  writeFileSync(guestRunner, `#!/bin/sh\nexport HOME=${JSON.stringify(guestHome)} PATH=${JSON.stringify(guestPath)}\nexec "$@"\n`, { mode: 0o755 });
  writeFileSync(installMachineFixture(taskHome()), JSON.stringify({ local: placesUnder(root), machines: { box: { ...machineFolders, run: [guestRunner], files, shared: [root] } } }));
}
const bin = join(guest ? guestHome : root, ".local/bin");
mkdirSync(bin, { recursive: true });
const hostCli = join(bin, "passe-session-host");
mkdirSync(cwd, { recursive: true });
mkdirSync(taskHome(), { recursive: true });
seedModels(taskHome());
const agentScript = `#!${process.execPath}
const fs = require('node:fs');
const path = require('node:path');
const pi = path.basename(process.argv[1]) === 'pi';
const id = pi ? require('node:crypto').randomUUID() : process.argv[process.argv.indexOf(process.argv.includes('--resume') ? '--resume' : '--session-id') + 1];
const dir = process.env.PASSE_SESSION_DIR;
const saved = JSON.parse(fs.readFileSync(path.join(dir, 'record.json')));
if (saved.run.pane !== ${JSON.stringify(guest ? 'session-host/machine/box/' : 'session-host/local/')} + process.env.SESSION_HOST_RUN) process.exit(3);
if (!${JSON.stringify([inside, closeInside, delayedInside])}.includes(process.cwd()) || saved.run.machine !== ${guest ? "'box'" : "undefined"}) process.exit(4);
if (process.env.SESSION_HOST_STATE !== ${JSON.stringify(guest ? join(guestHome, ".local/state/passe-session-host") : join(taskHome(), "host-runs"))}) process.exit(5);
const transcript = pi ? process.argv[process.argv.indexOf('--session') + 1] : path.join(${JSON.stringify(root)}, 'projects', process.cwd().replace(/[^A-Za-z0-9-]/g, '-'), id + '.jsonl');
fs.mkdirSync(path.dirname(transcript), { recursive: true });
if (pi) fs.appendFileSync(transcript, JSON.stringify({ type: 'session', id, cwd: process.cwd() }) + '\\n');
fs.appendFileSync(transcript, JSON.stringify({ message: { role: 'user', content: process.argv.at(-1) } }) + '\\n');
process.stdin.setRawMode(true);
process.stdout.write('\\x1b[?1049h\\x1b[?2004hCHILD=' + process.pid + '\\r\\n');
process.stdin.on('data', data => {
  fs.appendFileSync(path.join(dir, 'input.bin'), data);
  process.stdout.write('INPUT=' + data.toString() + '\\r\\n');
});
setTimeout(async () => {
  const { writeReport } = await import(${JSON.stringify(new URL("../agent/hooks/session-report.mjs", import.meta.url).href)});
  const report = activity => writeReport(dir, { pid: process.pid, harnessId: id, transcript, activity, ended: false });
  if (process.cwd() !== ${JSON.stringify(delayedInside)}) return report(process.cwd() === ${JSON.stringify(closeInside)} ? undefined : 'idle');
  report('busy');
  const turn = setInterval(() => {
    if (!fs.existsSync(path.join(dir, 'end-turn'))) return;
    clearInterval(turn);
    report('idle');
  }, 50);
}, 350);
`;
for (const agent of ["claude", "pi"]) writeFileSync(join(bin, agent), agentScript, { mode: 0o755 });

async function reopen(sessionId: string, pid: number, interaction: string) {
  const electron = createRequire(import.meta.url)("electron") as string;
  const child = spawn(electron, [resolve(".github/fixtures/host-view.cjs"), sessionId, String(pid), interaction], {
    env: { ...process.env, PASSE_HEADLESS: "1" }, stdio: "pipe", timeout: 65_000, killSignal: "SIGKILL",
  });
  let output = "", errors = "";
  child.stdout.on("data", chunk => { output = (output + chunk).slice(-6000); });
  child.stderr.on("data", chunk => { errors = (errors + chunk).slice(-6000); });
  const code = await new Promise((resolve, reject) => { child.once("error", reject); child.once("close", resolve); });
  assert.equal(code, 0, errors);
  assert.ok(output.split("\n").includes(`verified ${interaction} ${sessionId} ${pid}`), `No verified detach for ${interaction}: ${errors}`);
}

async function interruptGuestLaunch(work: () => Promise<void>) {
  renameSync(hostCli, `${hostCli}.online`);
  writeFileSync(hostCli, `#!/bin/sh
if [ "$1" = launch ]; then
  mkdir -m 700 "$HOME/.local/state/passe-session-host/$2"
  exit 1
fi
exec "$0.online" "$@"
`, { mode: 0o755 });
  try { await work(); }
  finally { renameSync(`${hostCli}.online`, hostCli); }
}

async function verifyGuestRetry(owner: Session) {
  assert.ok(workflows.phaseDone(owner, "Research complete", "implement").ok);
  await interruptGuestLaunch(async () => {
    const result = await handoffSession(owner, { advance: true }, io);
    assert.ok(!result.ok);
    assert.match(result.why, /Could not confirm launch on box/);
    assert.equal(workflows.read(round)?.why, result.why);
  });
  const interrupted = workflows.read(round)!;
  await tickWorkflows(scan().sessions, io);
  await tickWorkflows(scan().sessions, io);
  const blocked = workflows.read(round)!;
  assert.equal(blocked.status, "blocked");
  assert.deepEqual(blocked, interrupted, "readiness checks preserve the original guest launch error and pending handoff");
  const target = blocked.pending!.target!;
  assert.match(target, /^session-host\/machine\/box\//);
  assert.equal(inspectHost(target).phase, "outcome-unknown", "a normal tick never seals a launch");
  renameSync(guestRunner, `${guestRunner}.offline`);
  try {
    const offline = retryWorkflow(round, { ...io, sessions: () => [owner] });
    assert.ok(!offline.ok && offline.why.includes("box"), JSON.stringify(offline));
    assert.deepEqual(workflows.read(round), blocked);
  } finally { renameSync(`${guestRunner}.offline`, guestRunner); }
  const retry = retryWorkflow(round, io);
  assert.ok(retry.ok, JSON.stringify(retry));
  assert.equal(inspectHost(target).phase, "launch-error");
  assert.equal(inspectHost(owner.address!).phase, "ready");
  assert.equal(workflows.read(round)?.pending, undefined);
  assert.equal(retryWorkflow(round, io).ok, false);
  const count = allRecords().length;
  await tickWorkflows(scan().sessions, io);
  await tickWorkflows(scan().sessions, io);
  const current = workflows.read(round)!;
  assert.equal(current.status, "running", current.why);
  assert.equal(current.phases[current.index].name, "implement");
  assert.equal(allRecords().length, count + 1, "only one replacement was launched");
  const next = scan().sessions.find(s => s.address === current.owner?.address)!;
  assert.equal(next.host?.phase, "ready");
  assert.notEqual(next.address, target);
  assert.equal(inspectHost(owner.address!).phase, "ended");
  return next;
}

async function verifyGuestWake(owner: Session) {
  checkRecords({ line: scan(), panes: { live: undefined, panes: [] }, processes: { args: new Map(), parents: new Map() } });
  const note = "Continue the implementation from this note.";
  assert.ok(parkCaller(owner, note, { at: Date.now() }).ok);
  const settled = await settleParking({ sessions: [owner] });
  assert.ok(settled[0]?.ok, JSON.stringify(settled));
  const key = keyOf(cwd);
  const park = checked(key, Date.now(), true)!;
  await tickWorkflows(scan().sessions, io);
  const before = workflows.read(round)!;
  assert.equal(before.status, "parked");
  await interruptGuestLaunch(async () => {
    const failed = await wake(park, request => openSession(request, io));
    assert.ok(!failed.ok);
    assert.match(failed.why, /Could not confirm launch on box/);
  });
  const notice = scan().failedWakes?.[0];
  assert.ok(notice);
  const { record, pane } = notice;
  assert.match(pane, /^session-host\/machine\/box\//);
  assert.match(notice.detail, /Could not confirm launch on box/);
  assert.equal(wakeUpdates([notice], new Set())[0].action, "Retry");
  assert.equal(inspectHost(pane).phase, "outcome-unknown");
  const count = allRecords().length;
  const retry = () => retryWake(record, pane, io);
  renameSync(guestRunner, `${guestRunner}.offline`);
  try { assert.equal((await retry()).ok, false); }
  finally { renameSync(`${guestRunner}.offline`, guestRunner); }
  assert.equal(allRecords().length, count);
  assert.deepEqual(workflows.read(round), before);
  assert.deepEqual(readPark(key), park);
  const [result, duplicate] = await Promise.all([retry(), retry()]);
  assert.ok(result.ok, JSON.stringify(result));
  assert.equal(duplicate.ok, false);
  assert.equal((await retry()).ok, false);
  assert.equal(allRecords().length, count + 1);
  assert.equal(inspectHost(pane).phase, "launch-error");
  assert.equal(readPark(key), undefined);
  assert.equal(readFileSync(notePath(key), "utf8"), note);
  const after = workflows.read(round)!;
  assert.deepEqual([after.index, after.completed, after.status], [before.index, before.completed, "running"]);
  const line = scan();
  assert.equal(line.failedWakes, undefined);
  assert.ok(!line.gone.some(row => row.sessionId === record));
  const next = line.sessions.find(row => row.address === after.owner?.address)!;
  assert.equal(next.host?.phase, "ready");
  assert.notEqual(next.address, pane);
  assert.equal(readRecord(next.recordId!)?.previous, park.recordId);
  return next;
}

async function verifyLineClose(other: string) {
  const repo = realpathSync(mkdtempSync(join(tmpdir(), "passe-close-repo-")));
  const git = (...args: string[]) => execFileSync("git", ["-C", repo, ...args], { stdio: "pipe" });
  git("init", "-b", "main");
  git("-c", "user.name=fixture", "-c", "user.email=fixture@localhost", "commit", "--allow-empty", "-m", "seed");
  git("worktree", "add", "--detach", closeInside, "HEAD");
  const tree = guest ? join(files, closeInside) : closeInside;
  if (guest) {
    mkdirSync(tree, { recursive: true });
    const mountedRepo = join(files, repo);
    mkdirSync(dirname(mountedRepo), { recursive: true });
    symlinkSync(repo, mountedRepo);
  }
  const opened = await openSession({ cwd: tree, agent: "claude" }, io);
  assert.ok(opened.ok, JSON.stringify(opened));
  const row = opened.session, address = row.address!;
  assert.equal(row.detail, "running");
  const input = join(taskHome(), "sessions", row.recordId!, "input.bin");
  const pasteBytes = (text: string) => `\x1b[200~${text}\x1b[201~\r`;
  const detached = "detached message";
  assert.deepEqual(await pasteLater(address, detached), { ok: true });
  const viewer = attachHost(address, () => {}, () => {});
  try {
    const asked = await close(row, (selected, text) => pasteLater(selected.address!, text));
    assert.ok(asked.ok, JSON.stringify(asked));
    const external = loadMultiplexers(pluginsDir()).get("session-host");
    assert.ok(external?.kind === "run" && external.sendMessage);
    const blocked = await external.sendMessage(address, "not the controller");
    assert.ok(!blocked.ok && /another viewer/i.test(blocked.why), JSON.stringify(blocked));
    const invalid = await pasteLater(address, "\u001b[0m");
    assert.ok(!invalid.ok && /plain message text/.test(invalid.why), JSON.stringify(invalid));
    const expected = pasteBytes(detached) + pasteBytes(archiveMessage(true));
    const until = Date.now() + 5000;
    while ((!existsSync(input) || readFileSync(input, "utf8") !== expected) && Date.now() < until) await delay(50);
    assert.equal(readFileSync(input, "utf8"), expected);
    assert.deepEqual(await settleArchiving({ sessions: scan().sessions }), []);
    assert.equal(inspectHost(address).phase, "ready");
    assert.equal(existsSync(closeInside), true);
    assert.equal(archiveCaller(row, "Close action verified").ok, true);
    const settled = await settleArchiving({ sessions: scan().sessions });
    assert.equal(settled.length, 1);
    assert.ok(settled[0].ok, JSON.stringify(settled));
    assert.equal(binned().find(one => one.sessionId === row.sessionId)?.note, "Close action verified");
    assert.equal(existsSync(closeInside), false);
    assert.equal(inspectHost(address).phase, "ended");
    assert.equal(inspectHost(other).phase, "ready");
    console.log("ok Line Close delivers once to the attached run, waits for its note, bins its tree and leaves the other run live");
  } finally { viewer.close(); }
}

async function verifyRestart(owner: Session): Promise<Session> {
  const phase = workflows.read(round)!;
  const before: Session = { ...owner, workflow: workflows.progress(phase) };
  const want = { flag: "--effort high", label: "Artifacts", with: true as const };
  assert.ok(beginStep(before, "restart", { detail: { want } }).ok);
  const refused = await restartHosted({ session: { ...before, address: `${before.address}0` }, want }, io);
  assert.equal(refused.ok, false);
  assert.equal(inspectHost(before.address!).phase, "ready", "a restart that cannot confirm its session stops nothing");

  const restarted = await restartHosted({ session: before, want, message: "Carry on." }, io);
  assert.ok(restarted.ok, JSON.stringify(restarted));
  const after = restarted.session;
  assert.equal(after.sessionId, before.sessionId, "the conversation is kept");
  assert.notEqual(after.address, before.address);
  assert.equal(inspectHost(before.address!).phase, "ended");
  assert.equal(readRecord(before.recordId!)?.state, "ended");
  assert.equal(readRecord(after.recordId!)?.previous, before.recordId);
  assert.equal(readRecord(after.recordId!)?.effort, "high");
  assert.equal(recordRow(readRecord(after.recordId!)!).model, "claude-opus-5-5", "an effort change keeps the model");
  const line = scan();
  assert.equal(line.sessions.filter(one => one.sessionId === before.sessionId).length, 1);
  assert.ok(!line.gone.some(one => one.record === before.recordId), "the replaced run is not lost");
  const now = workflows.read(round)!;
  assert.deepEqual([now.status, now.index, now.owner?.address], ["running", phase.index, after.address]);
  console.log("ok a restart reopens the same conversation in a new run and keeps its workflow phase");
  return after;
}

async function verifyDelayedTurnEnd() {
  const tree = guest ? join(files, delayedInside) : delayedInside;
  mkdirSync(delayedInside, { recursive: true });
  mkdirSync(tree, { recursive: true });
  const task = "20261209-110000-delayed-turn";
  const taskRound = roundDir(task);
  const log = start(task, "Return a review while implement ends its turn");
  mkdirSync(taskRound, { recursive: true });
  writeFileSync(join(taskRound, "worktree"), tree + "\n");
  claim(tree, task);
  writeFileSync(join(workflowsDir(), "delayed-turn.yaml"), `phases:
  - { name: implement, agent: claude, model: opus, effort: medium, instruction: Implement the task. }
  - { name: review, agent: pi, model: openai-codex/gpt-6.2-astra, effort: high, instruction: Review the implementation. }
`);
  const opened = await openSession({ cwd: tree, agent: "claude", log }, io);
  assert.ok(opened.ok, JSON.stringify(opened));
  const implementer = opened.session;
  workflows.adopt(workflows.create(taskRound, log, snapshot("delayed-turn")), implementer);

  const launched = () => allRecords().filter(record => record.run.worktree === tree);
  const row = (address: string) => scan().sessions.find(session => session.address === address);
  const owner = () => row(workflows.read(taskRound)!.owner!.address!)!;
  const tick = () => tickWorkflows(scan().sessions, io, () => true, workflows.runs([task]));
  const endTurn = async (session: Session) => {
    writeFileSync(join(taskHome(), "sessions", session.recordId!, "end-turn"), "");
    const until = Date.now() + 5000;
    while (row(session.address!)?.status !== "idle" && Date.now() < until) await delay(50);
    assert.equal(row(session.address!)?.status, "idle");
  };

  const handedOver = await endPhase(implementer, "Ready for review.", undefined, io);
  assert.ok(handedOver.ok, JSON.stringify(handedOver));
  const reviewer = owner();
  assert.equal(reviewer.agent, "pi");
  assert.notEqual(reviewer.address, implementer.address);
  assert.equal(row(implementer.address!)?.status, "busy");

  const findings = "Address the review findings.";
  const returned = await endPhase(reviewer, findings, "implement", io);
  assert.ok(returned.ok, JSON.stringify(returned));
  await endTurn(reviewer);
  await tick();
  await tick();
  const waiting = workflows.read(taskRound)!;
  assert.equal(waiting.status, "running", waiting.why);
  assert.equal(waiting.owner?.address, reviewer.address);
  assert.equal(waiting.retiring?.address, implementer.address);
  assert.equal(inspectHost(implementer.address!).phase, "ready", "an unfinished turn is not cut off");
  assert.equal(launched().length, 2, "no successor starts beside the retiring host");

  await endTurn(implementer);
  await tick();
  assert.equal(inspectHost(implementer.address!).phase, "ended");
  assert.equal(workflows.read(taskRound)?.retiring, undefined);
  for (let i = 0; i < 3; i++) await tick();

  const resumed = workflows.read(taskRound)!;
  assert.equal(resumed.status, "running", resumed.why);
  assert.equal(resumed.phases[resumed.index].name, "implement");
  assert.equal(resumed.pending, undefined);
  assert.equal(resumed.retiring, undefined);
  assert.equal(launched().length, 3, "exactly one successor starts");
  assert.equal(inspectHost(reviewer.address!).phase, "ended");
  const successor = owner();
  assert.deepEqual(scan().sessions.filter(session => session.cwd === tree).map(session => session.address), [successor.address]);
  assert.equal(successor.agent, "claude");
  assert.equal(successor.host?.phase, "ready");
  assert.ok(![implementer.address, reviewer.address].includes(successor.address));
  assert.ok(readFileSync(transcriptOf(successor), "utf8").includes(findings), "the successor receives the review");
  console.log("ok a review returned during a delayed turn waits for the original host to retire, then starts exactly one successor");
}

try {
  let sawStarted = false;
  const log = start(id, "Exercise host handoff");
  process.env.PATH = [dirname(process.execPath), "/usr/bin", "/bin"].join(":");
  const missing = await openSession({ cwd, agent: "claude", log }, io);
  assert.ok(!missing.ok && missing.why.includes("Install passe-session-host"), JSON.stringify(missing));
  assert.equal(allRecords().length, 0);
  symlinkSync(realpathSync(installed), hostCli);
  const result = await openSession({ cwd, agent: "claude", log, message: "literal ' $HOME ; $(no-shell)" }, {
    ...io, sessions: () => { const sessions = scan().sessions; if (sessions.some(s => s.host?.phase === "started" && !s.host.ready)) sawStarted = true; return sessions; },
  });
  assert.ok(result.ok, JSON.stringify(result));
  assert.ok(sawStarted);
  const source = result.session;
  assert.equal(source.host?.ready, true);
  const { states: statuses } = await inspectHosts([source.address!], AbortSignal.timeout(5_000));
  assert.deepEqual(statuses.get(source.address!), inspectHost(source.address!), "scheduled reads preserve the run's identity and guest boot evidence");
  assert.equal(source.detail, "turn ended, nothing running");
  assert.equal(source.machine, guest ? "box" : undefined);
  assert.equal(source.cwd, cwd);
  const disconnect = guest ? guestRunner : hostCli;
  renameSync(disconnect, `${disconnect}.offline`);
  try {
    assert.equal(inspectHost(source.address!).phase, "outcome-unknown");
    assert.equal(stopHost(source.address!), false);
    assert.ok(!scan().sessions.some(s => s.pid === source.pid));
    const retry = await openSession({ cwd, agent: "claude" }, { ...io, backend: () => "tmux" });
    assert.ok(!retry.ok && retry.why.includes("no duplicate"), JSON.stringify(retry));
    assert.equal(allRecords().length, 1);
  } finally { renameSync(`${disconnect}.offline`, disconnect); }
  assert.equal(inspectHost(source.address!).pid, source.pid);
  console.log("ok missing host gives installation guidance; unreachable run cannot be stopped or replaced");
  execFileSync(process.execPath, ["build.mjs"], { stdio: "pipe" });
  renameSync(hostCli, `${hostCli}.online`);
  writeFileSync(hostCli, `#!/bin/sh
if [ "$1" = attach ] && mkdir "$0.refused" 2>/dev/null; then
  echo 'Another viewer has control' >&2
  exit 1
fi
exec "$0.online" "$@"
`, { mode: 0o755 });
  try { await reopen(source.sessionId, source.pid, "write"); }
  finally { renameSync(`${hostCli}.online`, hostCli); }
  await reopen(source.sessionId, source.pid, "read");
  assert.equal(inspectHost(source.address!).pid, source.pid);
  console.log("ok closing a row only detaches; two Passe processes render the same alternate screen, input and child PID");

  mkdirSync(workflowsDir(), { recursive: true });
  installPlugins(resolve("plugins"), ["workflows"]);
  plantWorkflows(workflowsDir());
  mkdirSync(round, { recursive: true });
  writeFileSync(join(round, "worktree"), cwd + "\n");
  claim(cwd, id);
  const run = workflows.create(round, log, snapshot("bug"));
  workflows.adopt(run, source);
  const worker = spawnSync(process.execPath, [fileURLToPath(import.meta.url), "interrupt"], { encoding: "utf8", timeout: 30_000 });
  assert.equal(worker.status, 86, worker.stderr);
  const committed = workflows.read(round)!;
  assert.equal(committed.status, "running");
  assert.equal(committed.pending, undefined);
  assert.equal(committed.retiring?.address, source.address);
  assert.ok(!existsSync(join(round, "workflow.lock")));
  let successor = scan().sessions.find(s => s.address === committed.owner?.address)!;
  assert.ok(successor.host?.ready);
  assert.notEqual(successor.pid, source.pid);
  assert.notEqual(successor.address, source.address);
  assert.equal(inspectHost(source.address!).phase, "ready");
  const lifecycle = windowLifecycle(resolve("dist/lifecycle-worker.cjs"));
  try {
    const mismatched = await lifecycle.transitions.retire(round, { ...source, address: successor.address }, successor, false);
    assert.equal(mismatched.ok, false);
    assert.equal(inspectHost(source.address!).phase, "ready");
    assert.equal(inspectHost(successor.address!).phase, "ready");
    await tickWorkflows(scan().sessions, io, () => true, undefined, Infinity, lifecycle.transitions);
  } finally { lifecycle.stop(); }
  assert.equal(workflows.read(round)?.owner?.address, successor.address);
  assert.equal(workflows.read(round)?.retiring, undefined);
  assert.equal(inspectHost(source.address!).phase, "ended");
  assert.equal(readRecord(source.recordId!)?.run.hostExit?.phase, "ended");
  const afterHandoff = scan();
  assert.ok(afterHandoff.sessions.some(s => s.recordId === successor.recordId));
  assert.ok(!afterHandoff.gone.some(g => g.sessionId === source.recordId), "the retired source is not lost");
  assert.equal(inspectHost(successor.address!).pid, successor.pid);
  assert.equal(inspectHost(successor.address!).phase, "ready");
  console.log("ok interruption after ownership transfer leaves the lock free and the successor in charge; recovery stops only the source");
  await verifyLineClose(successor.address!);
  successor = await verifyRestart(successor);
  let last = successor;
  if (guest) {
    const old = readRecord(successor.recordId!)!;
    assert.ok(old.run.guestBoot, "the ready run's Linux boot was saved");
    const earlier = { ...old.run.guestBoot, bootId: "00000000-0000-4000-8000-000000000001" };
    assert.ok(updateRecord(old.id, { run: { ...old.run, guestBoot: earlier } }, { cause: "simulate an earlier guest boot", by: "check" }).ok);
    assert.ok(stopHost(successor.address!));
    renameSync(hostCli, `${hostCli}.real`);
    writeFileSync(hostCli, `#!/bin/sh\nif [ "$1" = status ] && [ "$2" = ${successor.address!.split("/").at(-1)} ]; then printf '%s\\n' '{"phase":"outcome-unknown"}'; exit 0; fi\nexec "$0.real" "$@"\n`, { mode: 0o755 });
    writeFileSync(join(cwd, ".git"), "gitdir: fixture\n");
    const check = () => checkRecords({ line: scan(), panes: { live: undefined, panes: [] }, processes: { args: new Map(), parents: new Map() } });
    check();
    const gone = scan().gone.find(row => row.record === old.id)!;
    assert.equal(gone?.went, guestRestarted);
    assert.equal(gone.model, "claude-opus-5-5", "the workflow's opus shorthand resolves to the configured model when the transcript has no assistant response");
    const before = workflows.read(round)!;
    workflows.orphan(before);
    const launch = (request: Parameters<typeof openSession>[0]) => openSession(request, io);
    const recovered = await recoverGuest(gone, true, launch);
    assert.deepEqual(recovered, { ok: true });
    last = scan().sessions.find(s => s.sessionId === successor.sessionId)!;
    assert.notEqual(last.address, successor.address);
    assert.equal(readRecord(last.recordId!)?.previous, old.id);
    const after = workflows.read(round)!;
    assert.equal(after.status, "running");
    assert.deepEqual([after.index, after.completed, after.owner?.address], [before.index, before.completed, last.address]);
    assert.equal((await recoverGuest(gone, true, launch)).ok, false);
    assert.equal(scan().sessions.filter(s => s.sessionId === successor.sessionId).length, 1);
    const input = join(taskHome(), "sessions", last.recordId!, "input.bin");
    const until = Date.now() + 5000;
    while (!existsSync(input) && Date.now() < until) await delay(50);
    assert.match(readFileSync(input, "utf8"), /restart is not approval/);
    console.log("ok a changed guest boot restores the same conversation and phase once before sending the recovery instruction");

    const tree = join(files, root, "pi-worktree");
    mkdirSync(tree, { recursive: true });
    writeFileSync(join(tree, ".git"), "gitdir: fixture\n");
    const transcript = join(root, "recorded-pi.jsonl");
    const harnessId = "pi-conversation";
    writeFileSync(transcript, [
      { type: "session", id: harnessId, cwd: join(root, "pi-worktree") },
      { type: "model_change", id: "model", provider: "openai-codex", modelId: "gpt-6.2-astra" },
      { type: "thinking_level_change", id: "effort", parentId: "model", thinkingLevel: "xhigh" },
    ].map(row => JSON.stringify(row)).join("\n") + "\n");
    const pi = createRecord({ origin: "launched", state: "live", agent: "pi", harnessId, transcript, model: "openai-codex/gpt-6.2-sol", effort: "medium",
      run: { worktree: tree, machine: "box", guestBoot: earlier, startedAt: Date.now(), pane: "session-host/machine/box/00000000-0000-4000-8000-000000000003" } }, { cause: "guest fixture", by: "check" });
    const rebooted = { phase: "unknown-run" as const, guestBoot: old.run.guestBoot };
    observeGuestBoot(pi, rebooted, Date.now());
    const lost = scan().gone.find(row => row.record === pi.id)!;
    const requests: Parameters<typeof openSession>[0][] = [];
    const attempt = () => recoverGuest(lost, true, async request => {
      requests.push(request);
      return { ok: false, why: "Launch not confirmed" };
    }, () => rebooted);
    assert.deepEqual(await attempt(), { ok: false, why: "Launch not confirmed" });
    assert.equal(scan().gone.find(row => row.record === pi.id)?.why, "Launch not confirmed");
    assert.equal((await attempt()).ok, false);
    assert.equal(requests.length, 1);
    assert.equal(requests[0]!.resume, transcript);
    assert.equal(requests[0]!.resumeId, harnessId);
    assert.deepEqual(requests[0]!.flags, ["--model", "openai-codex/gpt-6.2-astra", "--thinking", "xhigh"]);
    console.log("ok Pi uses the recorded path and current branch settings; an uncertain launch stays visible and is not retried");
    renameSync(`${hostCli}.real`, hostCli);
    last = await verifyGuestRetry(last);
    console.log("ok Retry requires the guest to seal an interrupted launch before one replacement starts");
    last = await verifyGuestWake(last);
    console.log("ok Retry seals an interrupted guest wake and resumes the parked workflow once");
  }
  await verifyDelayedTurnEnd();
  assert.ok(stopHost(last.address!));
  const line = scan();
  assert.match(line.gone.find(g => g.sessionId === last.recordId)?.went ?? "", /^exited \(code/);
  checkRecords({ line, panes: { live: undefined, panes: [] }, processes: { args: new Map(), parents: new Map() } });
  assert.equal(readRecord(last.recordId!)?.run.hostExit?.phase, "ended");
  assert.ok(scan().gone.some(g => g.sessionId === last.recordId), "an unexpected exit stays visible after it is recorded");
} finally {
  for (const record of allRecords()) if (record.run.pane?.startsWith("session-host/")) stopHost(record.run.pane);
}
