import "./fixture-harness-host.ts";
import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import "./fixture-workflow-host.ts";
import "./fixture-catalog.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { sessionNameFor } from "./multiplexer.ts";
import { adapterFor } from "./multiplexer-plugins.ts";
import type { Session } from "./line.ts";
import type { SessionRecord } from "./session-record.ts";
import type { Runtime } from "./lifecycle.ts";
import type { Block } from "../plugins/workflows/blocked-workflows.ts";
import type { Identity } from "../plugins/workflows/workflow-run.ts";

const home = realpathSync(mkdtempSync(join(tmpdir(), "workflow-run-")));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi", "tmux", "session-host");
const { installSessionPlugins } = await import("./fixture-session-plugins.ts");
installSessionPlugins();
const { passeHome } = await import("./passe-home.ts");
const { blockedWorkflowUpdates } = await import("../plugins/workflows/blocked-workflows.ts");
const W = await import("../plugins/workflows/workflow-run.ts");
const { specIn } = await import("./fixture-pane-command.ts");
const argvOf = (call: readonly string[]) => specIn(call.at(-1)!)!.argv;
const { harness, snapshot } = await import("../plugins/workflows/workflow.ts");
const { endPhase, handoffSession, retryWorkflow, startSession, tickWorkflows, receivedPrompt } = await import("./lifecycle.ts");
const { moveTo } = await import("./move.ts");
const { saveMessage } = await import("./continuation.ts");
const { start: log, claim } = await import("./log.ts");
const { piSessionsDir } = await import("../plugins/pi/paths.ts");
const { roundDir, workflowsDir } = await import("./paths.ts");
const { plantWorkflows } = await import("./fixture-workflows.ts");
mkdirSync(workflowsDir(), { recursive: true });
plantWorkflows(workflowsDir());
const P = await import("./parked.ts");
const A = await import("./archived.ts");
const { unpark } = await import("./parking.ts");
const { transcriptFile } = await import("../plugins/claude/transcript.ts");
const { launchedProcess } = await import("./fixture-records.ts");
const { expectsHostExit, handoffSuccessor, readRecord } = await import("./session-record.ts");
const { hostAddress } = await import("./session-host.ts");
let serial = 10_000_000;

function transcript(session: Session, prompt: string) {
  const file = session.agent === "pi" ? join(piSessionsDir(), "fixtures", `${session.sessionId}.jsonl`) : transcriptFile(session.sessionId, session.cwd);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, (session.agent === "pi" ? JSON.stringify({ type: "session", id: session.sessionId, cwd: session.cwd }) + "\n" : "") +
    JSON.stringify({ type: session.agent === "pi" ? "message" : "user", message: { role: "user", content: prompt } }) + "\n");
}

function fixture() {
  const id = `20260914-150000-test-${serial++}`;
  const round = roundDir(id);
  const cwd = join(home, `tree-${serial}`);
  mkdirSync(round, { recursive: true }); mkdirSync(cwd);
  writeFileSync(join(round, "accepted.md"), "the original task\n");
  const run = W.create(round, log(id, "the original task"), snapshot("bug"));
  let sessions: Session[] = [];
  const expo: Identity = { agent: "claude", pid: serial++, sessionId: `expo-${serial}`, cwd: home };
  transcript(expo as Session, "route this task");
  W.routed(round, expo);
  const calls: string[][] = [];
  let failReady = false;
  let failSpawn = false;
  let failKill = false;
  const atKill: { status: string; pending: boolean; locked: boolean }[] = [];
  const messages = new Map<string, string>();
  const windows = new Map<string, string>();
  const io: Runtime = {
    validate: (path) => path,
    received: (session, prompt) => !failReady && receivedPrompt(session, prompt),
    cont: (pid) => calls.push(["cont", String(pid)]),
    inPane: () => "running", backend: () => "tmux", timeout: 0, sleep: async () => {}, sessions: () => sessions,
    tmux(args) {
      calls.push(args);
      if (args[0] === "list-clients") return "191x53";
      if (args[0] === "has-session") {
        if (sessions.some((s) => s.address?.startsWith(sessionNameFor(cwd) + ":"))) return "";
        throw new Error("absent");
      }
      if (args[0] === "new-session" || args[0] === "new-window") {
        if (failSpawn) throw new Error("launch refused");
        const agent = argvOf(args)[0] as "claude" | "pi";
        const pid = serial++;
        const next = { agent, pid, sessionId: `s-${pid}`, cwd, worktree: basename(cwd),
          address: `${sessionNameFor(cwd)}:@${pid}.%${pid}`, status: "busy", bucket: "working" } as Session;
        const prompt = argvOf(args).at(-1)!;
        messages.set(next.sessionId, prompt);
        transcript(next, prompt);
        windows.set(next.address!, args[args.indexOf("-n") + 1]);
        sessions.push(next);
        return next.address!;
      }
      if (args[0] === "kill-pane") {
        if (failKill) throw Object.assign(new Error("spawnSync /opt/homebrew/bin/tmux ETIMEDOUT"), { code: "ETIMEDOUT" });
        const now = W.read(round)!;
        atKill.push({ status: now.status, pending: !!now.pending, locked: existsSync(join(round, "workflow.lock")) });
        sessions = sessions.filter((s) => s.address !== args.at(-1));
      }
      if (args[0] === "display-message") {
        const target = args[args.indexOf("-t") + 1];
        const found = sessions.find((s) => s.address === target) ?? sessions.find((s) => s.cwd === cwd);
        if (!found) throw new Error("no server");
        const [name, rest] = found.address!.split(":");
        const [window, pane] = rest.split(".");
        return args.at(-1)!.replace("#{session_name}", name).replace("#{window_id}", window).replace("#{pane_id}", pane).replace("#{pane_pid}", String(found.pid));
      }
      if (args[0] === "list-panes") {
        const name = args[args.indexOf("-t") + 1].slice(1);
        const panes = sessions.filter((s) => s.address?.startsWith(`${name}:`));
        if (!panes.length) throw new Error("can't find session");
        return panes.map((s) => `${windows.get(s.address!) ?? "handoff"}\t${s.address}`).join("\n");
      }
      return "";
    },
  };
  return {
    run, round, cwd, expo, io, calls, messages, atKill,
    sessions: () => sessions,
    current: () => sessions.find((s) => W.matches(s, W.read(round)?.owner))!,
    state: () => W.read(round)!,
    setReady: (yes: boolean) => { failReady = !yes; },
    failSpawn: (yes: boolean) => { failSpawn = yes; },
    failKill: (yes: boolean) => { failKill = yes; },
    loseWorkflowWindows: () => { for (const pane of windows.keys()) windows.set(pane, "handoff"); },
    spawns: () => calls.filter((c) => c[0] === "new-session" || c[0] === "new-window"),
    async start() { return startSession(round, expo, { cwd: () => cwd, agent: "claude" }, io); },
    async tick() { return tickWorkflows(sessions, io); },
    dispose() { rmSync(round, { recursive: true, force: true }); sessions = []; },
  };
}

function hostedExpo(expo: Identity) {
  const { id } = launchedProcess(expo.agent, expo.sessionId, expo.pid, expo.cwd, { pane: hostAddress(randomUUID()) });
  return () => readRecord(id)!;
}

{
  const detached = fixture();
  const { useWorkflows } = await import("./workflows-use.ts");
  const { useWorkflowsPlugin } = await import("./fixture-workflows.ts");
  try {
    assert.ok((await detached.start()).ok);
    const source = detached.current();
    saveMessage(source, "Continue with the plain task.");
    const before = detached.state();
    useWorkflows(undefined);
    assert.deepEqual(await detached.tick(), []);
    assert.equal((await endPhase(source, "done", undefined, detached.io)).ok, false);
    assert.equal(retryWorkflow(detached.round, detached.io).ok, false);
    const handed = await handoffSession(source, {}, detached.io);
    assert.ok(handed.ok, JSON.stringify(handed));
    assert.deepEqual(detached.state(), before);
    assert.doesNotMatch([...detached.messages.values()].at(-1)!, /passe phase done/);
  } finally {
    useWorkflowsPlugin();
    detached.dispose();
  }
}

try {
  const f = fixture();
  const routedExpo = hostedExpo(f.expo);
  const started = await f.start();
  assert.equal(started.ok, true, JSON.stringify(started));
  assert.equal(f.state().status, "running");
  assert.equal(f.state().index, 0);
  assert.equal(handoffSuccessor(routedExpo()), f.current().sessionId);
  assert.equal(expectsHostExit(routedExpo()), true, "a routed expo can now be closed without a Lost notice");
  assert.ok(argvOf(f.spawns()[0]).join(" ").includes("--model opus --effort medium"));
  const researchLaunch = f.spawns()[0];
  assert.match(researchLaunch[researchLaunch.indexOf("-n") + 1], /^workflow-[a-f0-9-]+$/);
  assert.deepEqual(researchLaunch.slice(researchLaunch.indexOf("-x"), researchLaunch.indexOf("-x") + 4), ["-x", "191", "-y", "53"]);
  assert.equal(W.forSession(f.current())?.id, f.run.id);
  assert.equal(readFileSync(join(f.round, "worktree"), "utf8").trim(), f.cwd);
  W.routed(f.round, f.expo);
  assert.equal(f.state().status, "running");
  assert.notEqual(f.state().owner?.sessionId, f.expo.sessionId);
  const wrongCaller = await f.start();
  assert.equal(wrongCaller.ok, false);
  assert.equal(f.state().status, "running");
  const firstLatch = W.latch(f.state());
  assert.match(f.messages.get(f.current().sessionId)!, /Reproduce the bug/);
  assert.match(f.messages.get(f.current().sessionId)!, /passe phase done --message <file\.md>/);
  assert.doesNotMatch(f.messages.get(f.current().sessionId)!, /\.done\b/);
  assert.doesNotMatch(f.messages.get(f.current().sessionId)!, /Turn the research into/);
  assert.equal((await f.tick()).length, 0);
  const before = f.spawns().length;
  f.current().context = 200_000;
  saveMessage(f.current(), "Continue investigating the task.");
  log("other-log", "unrelated");
  claim(f.cwd, "other-log");
  assert.equal(W.forSession(f.current())?.id, f.run.id);
  assert.equal((await handoffSession(f.current(), {}, f.io)).ok, true);
  assert.match(f.messages.get(f.current().sessionId)!, /Continue investigating the task/);
  assert.doesNotMatch(f.messages.get(f.current().sessionId)!, /Last agent turn/);
  assert.equal(f.state().status, "running");
  assert.equal(f.state().index, 0);
  assert.equal(W.latch(f.state()), firstLatch);
  assert.equal(f.current().agent, "claude");
  assert.equal(f.spawns().length, before + 1);
  f.dispose();
  const relaunched = fixture();
  const replacement: Identity = { ...relaunched.expo, pid: serial++, sessionId: `expo-${serial}` };
  transcript(replacement as Session, "route this task again");
  const replaced = await startSession(relaunched.round, replacement, { cwd: () => relaunched.cwd, agent: "claude" }, relaunched.io);
  assert.equal(replaced.ok, true, JSON.stringify(replaced));
  assert.equal(relaunched.state().status, "running");
  relaunched.dispose();

  const guarded = fixture();
  const refused = await startSession(guarded.round, guarded.expo, {
    agent: "pi",
    async cwd(agent) { throw new Error(`Review required for ${agent}`); },
  }, guarded.io);
  assert.deepEqual(refused, { ok: false, why: "Review required for claude" });
  assert.equal(guarded.state().status, "routing");
  assert.equal(guarded.state().pending, undefined);
  assert.equal(guarded.spawns().length, 0);
  assert.equal((await guarded.start()).ok, true);
  guarded.dispose();

  const unfetched = fixture();
  const offline = await startSession(unfetched.round, unfetched.expo, { cwd: () => { throw new Error("git fetch origin failed"); }, agent: "claude" }, unfetched.io);
  assert.equal(offline.ok, false);
  assert.equal(unfetched.state().status, "routing");
  assert.equal(unfetched.spawns().length, 0);
  const retried = await unfetched.start();
  assert.equal(retried.ok, true, JSON.stringify(retried));
  assert.equal(unfetched.state().status, "running");
  unfetched.dispose();

  const full = fixture();
  assert.equal((await full.start()).ok, true);
  assert.equal((await handoffSession(full.current(), { agent: "pi" }, full.io)).ok, true);
  assert.equal(full.current().agent, "claude");
  assert.equal(full.state().index, 0);
  assert.ok(argvOf(full.spawns()[1]).join(" ").includes("--model opus --effort medium"));
  assert.equal(full.spawns()[1][0], "new-window");
  assert.equal(full.spawns()[1].includes("-x"), false);
  assert.match(full.spawns()[1][full.spawns()[1].indexOf("-n") + 1], /^workflow-[a-f0-9-]+$/);
  for (let i = 0; i < 8; i++) {
    const state = full.state();
    assert.equal(state.index, i);
    const note = full.messages.get(full.current().sessionId)!;
    assert.match(note, /passe phase done --message/);
    if (i > 0) assert.ok(note.includes(`Phase ${i} handed over.`), "the next phase is handed the message phase done was given");
    assert.ok(note.includes(state.phases[i].instruction));
    assert.ok(note.includes(join(state.round, "accepted.md")));
    assert.equal(W.movingTo(state, full.current()), undefined, "a phase still under way moves nowhere");
    assert.equal(W.phaseDone(full.expo, "Not the owner.").ok, false, "only the owner ends its phase");
    const done = W.phaseDone(full.current(), `Phase ${i + 1} handed over.`);
    assert.equal(done.ok, true, JSON.stringify(done));
    assert.equal(done.ok && done.final, i === 7, "only the last phase asks the user before it ends");
    if (i === 7) {
      assert.match(note, /passe phase done --message <file\.md>` in the background/);
      assert.equal(W.completed(full.state()), false, "the last phase is not done until the user presses Done");
      await full.tick();
      assert.equal(full.state().status, "running", "a tick leaves an unconfirmed last phase running");
      W.finishFinal(full.expo);
      assert.equal(full.state().status, "running", "only the owner finishes the workflow");
      assert.equal(W.finishFinal(full.current())?.keepsHistory, true);
      break;
    }
    assert.doesNotMatch(note, /passe phase done --message <file\.md>` in the background/);
    const again = W.phaseDone(full.current(), `Phase ${i + 1} handed over.`);
    assert.ok(again.ok && /was already done/.test(again.note), "a phase done twice stays done");
    assert.equal(W.movingTo(state, full.current()), state.phases[i + 1]?.name, "a finished phase moves to the next one");
    assert.equal(W.movingTo(state, full.expo), undefined, "only the owner moves");
    if (i < 7) {
      const pending = { id: "p", source: W.identity(full.current()), index: i + 1, cwd: full.cwd, prompt: "", started: 0 };
      assert.equal(W.movingTo({ ...state, status: "advancing", pending }, full.current()), state.phases[i + 1].name, "the source keeps moving while the successor starts");
      assert.equal(W.movingTo({ ...state, status: "blocked", pending }, full.current()), undefined, "a blocked handoff is idle again");
    }
    if (i === 0) {
      const n = full.spawns().length;
      await full.tick();
      assert.equal(full.spawns().length, n, "a session still in its turn keeps its phase");
      full.current().status = "idle";
      full.current().request = { onScreen: true };
      await full.tick();
      assert.equal(full.spawns().length, n);
      delete full.current().request;
      full.current().unread = ["20261027-110109-questions"];
      await full.tick();
      assert.equal(full.spawns().length, n, "an answer it has not read keeps its phase");
      assert.equal(full.state().index, 0);
      delete full.current().unread;
    }
    full.current().status = "idle";
    const results = await full.tick();
    assert.ok(results.every((r) => r.ok), JSON.stringify(results));
    const n = full.spawns().length;
    await full.tick();
    assert.equal(full.spawns().length, n);
  }
  assert.equal(full.state().status, "completed");
  assert.deepEqual(full.state().completed, ["research", "architect", "implement", "review", "pr", "deploy", "cleanup", "finalize"]);
  assert.equal(full.sessions().length, 1);
  assert.equal(full.current().agent, "claude");
  assert.equal(full.spawns().length, 9);
  assert.equal(full.spawns().filter((args) => argvOf(args)[0] === "pi" && argvOf(args).join(" ").includes("--model openai-codex/gpt-6.2-astra --thinking high")).length, 3);
  full.dispose();

  const jumping = fixture();
  assert.equal((await jumping.start()).ok, true);
  const end = async (note: string, next?: string) => {
    const done = W.phaseDone(jumping.current(), note, next);
    if (next) unlinkSync(W.latch(jumping.state()));
    assert.equal(done.ok, true, JSON.stringify(done));
    jumping.current().status = "idle";
    const results = await jumping.tick();
    assert.ok(results.every((r) => r.ok), JSON.stringify(results));
    return done;
  };
  const at = () => jumping.state().phases[jumping.state().index].name;
  assert.match(jumping.messages.get(jumping.current().sessionId)!, /--next <phase>/);
  assert.match(jumping.messages.get(jumping.current().sessionId)!, /naming one of: architect, implement, review, pr, deploy, cleanup, finalize\./);
  assert.equal(W.phaseDone(jumping.current(), "Nowhere.", "nowhere").ok, false, "an unknown phase is refused");
  assert.equal(W.phaseDone(jumping.current(), "Again.", "research").ok, false, "the current phase is continued by a context handoff, not reopened");
  assert.equal(existsSync(W.latch(jumping.state())), false, "a refused move leaves the phase open");
  const skip = W.phaseDone(jumping.current(), "No design needed.", "implement");
  assert.ok(skip.ok && /skips to phase implement/.test(skip.note), JSON.stringify(skip));
  unlinkSync(W.latch(jumping.state()));
  assert.ok(W.completed(jumping.state()), "the saved decision survives interruption before publishing a compatibility marker");
  assert.equal(W.movingTo(jumping.state(), jumping.current()), "implement");
  jumping.current().status = "idle";
  await jumping.tick();
  assert.equal(at(), "implement");
  assert.deepEqual(jumping.state().completed, ["research"]);
  assert.deepEqual(jumping.state().skipped, ["architect"]);
  assert.equal(jumping.state().next, undefined);
  assert.ok(jumping.messages.get(jumping.current().sessionId)!.includes("No design needed."), "the skipped-to phase is handed the message");
  await end("Implemented.");
  assert.equal(at(), "review");
  const reopen = await end("The fix breaks the cache; redesign it.", "architect");
  assert.ok(reopen.ok && /reopens phase architect/.test(reopen.note));
  assert.equal(at(), "architect");
  assert.deepEqual(jumping.state().completed, ["research"], "the reopened phase and those after it are no longer done");
  assert.equal(jumping.state().skipped, undefined, "a reopened phase is no longer skipped");
  for (const name of ["architect", "implement", "review"]) assert.equal(existsSync(join(W.latchDir(jumping.state()), `${name}.done`)), false, `${name} must run again`);
  assert.ok(jumping.messages.get(jumping.current().sessionId)!.includes("redesign it."));
  assert.equal(jumping.current().agent, "pi", "a reopened phase starts on its own configuration");
  await end("Redesigned.");
  assert.equal(at(), "implement", "after a reopened phase the run goes on in order");
  await end("Reimplemented.");
  await end("Reviewed.");
  assert.equal(at(), "pr");
  await end("Merged; nothing to deploy.", "finalize");
  assert.equal(at(), "finalize");
  assert.deepEqual(jumping.state().skipped, ["deploy", "cleanup"]);
  const regression = await end("The ticket shows a regression.", "implement");
  assert.equal(regression.ok && regression.final, false, "the last phase that reopens one does not ask the user");
  assert.equal(at(), "implement");
  assert.equal(jumping.state().status, "running");
  assert.equal(jumping.state().skipped, undefined, "phases skipped after the reopened one run again in order");
  await end("Fixed again.", "finalize");
  assert.deepEqual(jumping.state().skipped, ["review", "pr", "deploy", "cleanup"]);
  const last = W.phaseDone(jumping.current(), "All done.");
  assert.equal(last.ok && last.final, true);
  W.finishFinal(jumping.current());
  assert.equal(jumping.state().status, "completed");
  assert.deepEqual(jumping.state().completed, ["research", "architect", "implement", "finalize"], "done or skipped finishes the workflow");
  jumping.dispose();

  {
    const late = fixture();
    await late.start();
    assert.equal(W.phaseDone(late.current(), "Research done.").ok, true);
    saveMessage(late.current(), "The user asked to hand over.");
    assert.equal((await handoffSession(late.current(), {}, late.io)).ok, true);
    assert.equal(late.state().index, 1, "a handoff after phase done starts the next phase");
    assert.deepEqual(late.state().completed, ["research"]);
    assert.match(late.messages.get(late.current().sessionId)!, /phase 2\/8: architect/);
    assert.equal(W.phaseDone(late.current(), "Designed.").ok, true);
    assert.equal((await handoffSession(late.current(), { agent: "claude", chosen: true }, late.io)).ok, true);
    assert.equal(late.state().index, 2, "a model move after phase done starts the next phase");
    assert.equal(late.current().agent, harness(late.state().phases[2]), "the next phase starts on its own configuration, not the picked one");
    late.dispose();

    const stuck = fixture();
    await stuck.start();
    writeFileSync(W.latch(stuck.state()), "");
    const skipped = W.phaseDone(stuck.current(), "Research was done.", "implement");
    assert.ok(skipped.ok && /was already done\. Passe skips to phase implement/.test(skipped.note), JSON.stringify(skipped));
    assert.equal(stuck.state().next, 2);
    const kept = W.phaseDone(stuck.current(), "Research was done.");
    assert.ok(kept.ok && /skips to phase implement/.test(kept.note), "a repeat without --next keeps the chosen next phase");
    stuck.current().request = { onScreen: true };
    const held = await endPhase(stuck.current(), "Research was done.", "architect", stuck.io);
    assert.ok(held.ok && /request window is open/.test(held.note), JSON.stringify(held));
    assert.equal(stuck.state().next, undefined, "naming the following phase clears an earlier skip");
    assert.equal(stuck.state().index, 0, "an open relay holds the next phase");
    assert.equal(stuck.spawns().length, 1);
    delete stuck.current().request;
    const researching = stuck.current();
    const moved = await endPhase(researching, "Research was done.", undefined, stuck.io);
    assert.ok(moved.ok && /closes this session once it ends its turn/.test(moved.note), JSON.stringify(moved));
    assert.equal(stuck.state().index, 1, "phase done starts the next phase without waiting for a tick");
    assert.equal(stuck.state().status, "running");
    assert.equal(stuck.sessions().length, 2, "the session that ran phase done stays open so the command can return");
    assert.equal(stuck.state().retiring?.sessionId, researching.sessionId);
    await stuck.tick();
    assert.equal(stuck.sessions().length, 2, "a tick leaves the source open while its turn runs");
    researching.status = "idle";
    await stuck.tick();
    assert.deepEqual(stuck.sessions().map((s) => s.sessionId), [stuck.current().sessionId], "the finished session closes once its turn ends");
    assert.equal(stuck.state().retiring, undefined);
    assert.equal(stuck.state().retireAfterTurn, undefined);
    assert.ok(stuck.messages.get(stuck.current().sessionId)!.includes("Research was done."));
    stuck.dispose();
  }

  for (const kind of ["future", "symlink", "directory"] as const) {
    const x = fixture(); await x.start();
    if (kind === "future") {
      writeFileSync(W.latch(x.state(), 1), ""); writeFileSync(W.latch(x.state()), "");
    } else if (kind === "symlink") symlinkSync(join(x.round, "accepted.md"), W.latch(x.state()));
    else mkdirSync(W.latch(x.state()));
    x.current().status = "idle";
    await x.tick();
    assert.equal(x.state().status, "blocked");
    assert.equal(x.spawns().length, 1);
    x.dispose();
  }

  const settledFirst = fixture();
  await settledFirst.start();
  const finished = settledFirst.current();
  assert.equal(W.phaseDone(finished, "Research was done.").ok, true);
  const handedOn = await endPhase(finished, "Research was done.", undefined, settledFirst.io);
  assert.equal(handedOn.ok, true, JSON.stringify(handedOn));
  assert.deepEqual(settledFirst.atKill, [], "phase done returns before its own pane is closed");
  assert.equal(settledFirst.state().retireAfterTurn, true);
  const forwardsBefore = settledFirst.calls.filter((c) => c[0] === "select-window").length;
  finished.status = "idle";
  await settledFirst.tick();
  assert.deepEqual(settledFirst.atKill, [{ status: "running", pending: false, locked: false }],
    "the run is settled and unlocked before the source pane is closed");
  assert.ok(settledFirst.calls.filter((c) => c[0] === "select-window").length > forwardsBefore, "closing the source brings the successor forward");
  assert.equal(settledFirst.state().retiring, undefined, "a source that closed is no longer retiring");
  assert.equal(settledFirst.state().index, 1);
  settledFirst.dispose();

  const fast = fixture();
  await fast.start();
  const first = fast.current();
  assert.equal((await endPhase(first, "Ready for design.", undefined, fast.io)).ok, true);
  const second = fast.current();
  const queued = await endPhase(second, "Research again.", "research", fast.io);
  assert.equal(queued.ok, true);
  assert.equal(fast.spawns().length, 2);
  assert.equal(fast.state().retiring?.sessionId, first.sessionId);
  assert.equal(fast.state().next, 0);
  second.status = "idle";
  first.status = "idle";
  await fast.tick();
  assert.equal(fast.state().retiring, undefined);
  await fast.tick();
  assert.equal(fast.state().index, 0);
  assert.equal(fast.spawns().length, 3);
  assert.ok(fast.messages.get(fast.current().sessionId)!.includes("Research again."));
  fast.dispose();

  const slow = fixture();
  await slow.start();
  const researcher = slow.current();
  assert.equal(W.phaseDone(researcher, "Research was done.").ok, true);
  slow.failKill(true);
  const handed = await endPhase(researcher, "Research was done.", undefined, slow.io);
  assert.equal(handed.ok, true, JSON.stringify(handed));
  researcher.status = "idle";
  await slow.tick();
  assert.equal(slow.state().status, "running", "a source pane that does not close leaves the workflow running");
  assert.equal(slow.state().index, 1);
  assert.notEqual(slow.current().sessionId, researcher.sessionId);
  assert.equal(slow.state().retiring?.sessionId, researcher.sessionId);
  assert.equal(slow.state().retireAfterTurn, undefined, "a failed close is retried like any source left open");
  assert.equal(slow.sessions().length, 2);
  await slow.tick();
  assert.equal(slow.state().status, "running", "a tick that still cannot close the source does not block");
  assert.equal(slow.sessions().length, 2);
  slow.failKill(false);
  const forwards = slow.calls.filter((c) => c[0] === "select-window").length;
  await slow.tick();
  assert.equal(slow.state().retiring, undefined);
  assert.deepEqual(slow.sessions().map((s) => s.sessionId), [slow.current().sessionId], "a later tick closes the source");
  assert.equal(slow.calls.filter((c) => c[0] === "select-window").length, forwards, "the retry does not pull focus");
  assert.equal(W.phaseDone(slow.current(), "Designed.").ok, true);
  slow.dispose();

  const timeout = fixture(); timeout.setReady(false);
  const recoveringExpo = hostedExpo(timeout.expo);
  assert.equal((await timeout.start()).ok, false);
  assert.equal(expectsHostExit(recoveringExpo()), false, "an expo exit remains unexpected until its successor is ready");
  assert.equal(timeout.state().status, "blocked");
  assert.equal(timeout.sessions().length, 1);
  assert.equal(existsSync(join(timeout.round, "worktree")), false);
  const failures = ["failed.md", "handoff-failed"];
  for (const name of failures) writeFileSync(join(timeout.round, name), name);
  await timeout.tick();
  for (const name of failures) assert.equal(readFileSync(join(timeout.round, name), "utf8"), name);
  assert.equal(timeout.spawns().length, 1);
  timeout.setReady(true);
  const recovered = await timeout.tick();
  assert.ok(recovered.every((r) => r.ok));
  assert.equal(timeout.state().status, "running");
  for (const name of failures) {
    assert.equal(existsSync(join(timeout.round, name)), false);
    assert.equal(readFileSync(join(timeout.round, "retried", name), "utf8"), name);
  }
  assert.equal(timeout.sessions().length, 1);
  assert.equal(readFileSync(join(timeout.round, "worktree"), "utf8").trim(), timeout.cwd, "recovery records where the expo's session went");
  assert.equal(handoffSuccessor(recoveringExpo()), timeout.current().sessionId, "recovery also records the handoff before closing the expo");
  assert.equal(timeout.spawns().length, 1);
  timeout.dispose();

  const gap = fixture(); gap.setReady(false); await gap.start();
  const state = gap.state(); delete state.pending!.target; W.persist(state);
  gap.setReady(true); await gap.tick();
  assert.equal(gap.state().status, "running");
  assert.equal(gap.spawns().length, 1);
  gap.dispose();

  const lost = fixture(); lost.setReady(false); await lost.start();
  const interrupted = lost.state(); delete interrupted.pending!.target; W.persist(interrupted);
  lost.loseWorkflowWindows(); lost.setReady(true); await lost.tick();
  assert.equal(lost.state().pending?.target, undefined, "a missing workflow window is not answered by another pane in the session");
  assert.notEqual(lost.state().status, "running");
  lost.dispose();

  async function stuckHandoff() {
    const f = fixture(); await f.start();
    assert.equal(W.phaseDone(f.current(), "Research was done.").ok, true);
    f.setReady(false);
    f.current().status = "idle";
    await f.tick();
    await f.tick();
    assert.equal(f.state().status, "blocked");
    assert.match(f.state().why!, /is not ready/);
    assert.ok(f.state().pending?.target);
    return f;
  }

  {
    const early = fixture();
    await early.start();
    assert.ok(W.phaseDone(early.current(), "Research complete").ok);
    early.current().status = "idle";
    const invalid = { ...early.io, validate: () => { throw new Error("worktree path mismatch"); } };
    assert.equal((await handoffSession(early.current(), { advance: true }, invalid)).ok, false);
    const blocked = early.state();
    assert.equal(blocked.pending, undefined);
    assert.equal(W.retryPhaseBeforeLaunch(blocked), "architect");
    assert.equal(retryWorkflow(early.round, invalid).ok, false, "the root is checked again");
    assert.equal(retryWorkflow(early.round, { ...early.io, sessions: () => [] }).ok, false);
    const owner = early.current();
    assert.equal(retryWorkflow(early.round, { ...early.io, sessions: () => [owner, { ...owner, sessionId: "another" }] }).ok, false);
    assert.deepEqual(early.state(), blocked);
    delete blocked.blockedBeforeLaunch;
    assert.equal(W.retryPhaseBeforeLaunch(blocked), undefined, "unknown launch outcomes are not retried");
    blocked.why = "a session must start at the worktree root, not a subdirectory.";
    W.persist(blocked);
    assert.equal(retryWorkflow(early.round, early.io).ok, true, "also recover the old worktree validation failure");
    assert.equal(retryWorkflow(early.round, early.io).ok, false);
    assert.equal(early.spawns().length, 1);
    await early.tick();
    assert.equal(early.state().index, 1);
    assert.equal(early.spawns().length, 2, "the tick starts one successor and never repeats the completed phase");
    early.dispose();

    const dead = await stuckHandoff();
    const stuckPane = dead.state().pending!.target!;
    dead.io.inPane = () => "absent";
    dead.setReady(true);
    const retried = retryWorkflow(dead.round, dead.io);
    assert.ok(retried.ok && /passe starts phase architect again/.test(retried.note), JSON.stringify(retried));
    assert.ok(dead.calls.some((c) => c[0] === "kill-pane" && c.at(-1) === stuckPane), "the pane that never got an agent is closed");
    assert.equal(dead.state().status, "running");
    assert.equal(dead.state().pending, undefined);
    assert.equal(dead.state().index, 0);
    await dead.tick();
    assert.equal(dead.spawns().length, 3, "the retry launches exactly one new successor");
    assert.equal(dead.state().index, 1);
    assert.equal(dead.state().status, "running");
    assert.equal(dead.sessions().length, 1);
    dead.dispose();

    const hosted = fixture();
    await hosted.start();
    const source = hosted.current();
    assert.ok(W.phaseDone(source, "Research complete").ok);
    const pending = hosted.state();
    W.prepare(pending, source, hosted.cwd, true, "Continue");
    const address = hostAddress(randomUUID(), "box");
    W.targeted(pending, address);
    W.block(pending, "Interrupted launch");
    const interruptedLaunch = hosted.state();
    const host = adapterFor("session-host");
    assert.ok(host.kind === "run");
    const { sealLaunch, inspect } = host;
    try {
      host.sealLaunch = target => {
        assert.equal(target, address);
        assert.ok(existsSync(join(hosted.round, "workflow.lock")));
        return { phase: "outcome-unknown" };
      };
      const claimed = retryWorkflow(hosted.round, hosted.io);
      assert.ok(!claimed.ok && claimed.why.includes("outcome-unknown"), JSON.stringify(claimed));
      assert.deepEqual(hosted.state(), interruptedLaunch, "a worker that won the slot keeps the handoff blocked");
      delete host.sealLaunch;
      host.inspect = () => ({ phase: "outcome-unknown" });
      assert.equal(retryWorkflow(hosted.round, hosted.io).ok, false, "older adapters must not guess");
      host.inspect = () => ({ phase: "launch-error" });
      assert.ok(retryWorkflow(hosted.round, hosted.io).ok, "a confirmed failure still permits Retry");
    } finally { Object.assign(host, { sealLaunch, inspect }); hosted.dispose(); }

    const slowStart = await stuckHandoff();
    const before = slowStart.state();
    const refused = retryWorkflow(slowStart.round, slowStart.io);
    assert.ok(!refused.ok && /may still be starting/.test(refused.why), JSON.stringify(refused));
    assert.deepEqual(slowStart.state(), before, "a pane with a running agent is not touched");
    assert.equal(slowStart.calls.some((c) => c[0] === "kill-pane"), false);
    slowStart.dispose();

    const ownerless = await stuckHandoff();
    ownerless.io.inPane = () => "absent";
    const orphaned = retryWorkflow(ownerless.round, { ...ownerless.io, sessions: () => [] });
    assert.ok(!orphaned.ok && /not running/.test(orphaned.why), JSON.stringify(orphaned));
    assert.equal(ownerless.state().status, "blocked");
    ownerless.dispose();

    const committed = await stuckHandoff();
    const readyState = committed.state(); readyState.pending!.ready = true; W.persist(readyState);
    assert.equal(retryWorkflow(committed.round, committed.io).ok, false, "a committed successor is not retried");
    committed.dispose();

    const running = fixture(); await running.start();
    assert.equal(retryWorkflow(running.round, running.io).ok, false, "a running workflow has nothing to retry");
    running.dispose();

    const first = fixture(); first.setReady(false); await first.start();
    first.io.inPane = () => "absent";
    const unstarted = retryWorkflow(first.round, first.io);
    assert.ok(!unstarted.ok && /never started its first session/.test(unstarted.why), JSON.stringify(unstarted));
    first.dispose();
  }

  const failed = fixture(); failed.failSpawn(true); await failed.start();
  assert.equal(failed.state().status, "blocked");
  await failed.tick(); await failed.tick();
  assert.equal(failed.state().why, "launch refused", "a launch that opened no window keeps its own reason");
  assert.equal(failed.state().pending, undefined);
  assert.equal(failed.spawns().length, 1);
  assert.equal(failed.sessions().length, 0);
  failed.dispose();

  const racing = fixture();
  const results = await Promise.all([racing.start(), racing.start()]);
  assert.equal(results.filter((r) => r.ok).length, 1);
  assert.equal(racing.spawns().length, 1);
  const unrelated = join(racing.state().log, ".workflow", "older-run");
  mkdirSync(unrelated, { recursive: true }); writeFileSync(join(unrelated, "research.done"), "");
  await racing.tick();
  assert.equal(racing.spawns().length, 1);
  writeFileSync(W.latch(racing.state()), "");
  racing.current().status = "idle";
  await Promise.all([racing.tick(), racing.tick()]);
  assert.equal(racing.spawns().length, 2);
  assert.equal(racing.state().index, 1);
  const release = W.lock(racing.state());
  assert.throws(() => W.lock(racing.state()), /already running/);
  release();
  const lock = join(racing.round, "workflow.lock"); mkdirSync(lock);
  writeFileSync(join(lock, "owner.json"), JSON.stringify({ pid: 2147483647, birth: "gone" }));
  W.lock(racing.state())();
  racing.dispose();

  const restarted = fixture();
  await restarted.start();
  assert.equal(restarted.state().status, "running");
  const owner = restarted.current();
  const wasPid = restarted.state().owner!.pid;
  const wasPane = restarted.state().owner!.address;

  const live = restarted.sessions();
  live.splice(live.indexOf(owner), 1);
  const readBeforeTheOwnerWasWritten = 0;
  await tickWorkflows(live, restarted.io, () => true, undefined, readBeforeTheOwnerWasWritten);
  assert.equal(restarted.state().status, "running", "a session list read before the owner was written cannot show the owner missing");
  assert.equal(restarted.state().orphaned, undefined);
  await restarted.tick();
  assert.equal(restarted.state().status, "blocked");
  assert.equal(typeof restarted.state().orphaned, "number");
  assert.equal(restarted.spawns().length, 1);

  const back = { ...owner, pid: owner.pid + 1_000_000, address: `${sessionNameFor(restarted.cwd)}:@9001.%9001` } as Session;
  assert.notEqual(back.pid, wasPid);
  assert.notEqual(back.address, wasPane);
  restarted.sessions().push(back);
  await restarted.tick();
  assert.equal(restarted.state().status, "running");
  assert.equal(restarted.state().orphaned, undefined);
  assert.equal(restarted.state().owner!.pid, back.pid);
  assert.equal(restarted.state().owner!.address, back.address);
  assert.equal(W.forSession(back)?.id, restarted.run.id);

  writeFileSync(W.latch(restarted.state()), "");
  back.status = "idle";
  const advanced = await restarted.tick();
  assert.ok(advanced.every((r) => r.ok), JSON.stringify(advanced));
  assert.equal(restarted.state().index, 1);
  assert.equal(restarted.spawns().length, 2);
  assert.equal(restarted.sessions().some((s) => s.address === back.address), false);
  restarted.dispose();

  const napping = fixture();
  await napping.start();
  const sleeper = napping.current();
  const asleep = napping.sessions();
  asleep.splice(asleep.indexOf(sleeper), 1);
  await napping.tick();
  assert.equal(napping.state().status, "blocked");

  const record = P.ask({ cwd: sleeper.cwd, mode: "park", agent: sleeper.agent, worktree: sleeper.worktree,
    sessionId: sleeper.sessionId, pid: sleeper.pid });
  P.settled(record.key);
  const quiet = await napping.tick();
  assert.deepEqual(quiet, []);
  assert.equal(napping.state().status, "parked");
  assert.equal(napping.state().orphaned, undefined);
  assert.equal(napping.spawns().length, 1);
  assert.deepEqual(await napping.tick(), []);
  assert.equal(napping.state().status, "parked");

  P.forget(record.key);
  const woke = { ...sleeper, agent: "pi", pid: sleeper.pid + 2_000_000, sessionId: `woken-${serial++}`,
    address: `${sessionNameFor(napping.cwd)}:@9100.%9100` } as Session;
  transcript(woke, "woken from parking");
  napping.sessions().push(woke);
  await napping.tick();
  assert.equal(napping.state().status, "running");
  assert.equal(napping.state().why, undefined);
  assert.equal(napping.state().owner!.sessionId, woke.sessionId);

  writeFileSync(W.latch(napping.state()), "");
  woke.status = "idle";
  const resumed = await napping.tick();
  assert.ok(resumed.every((r) => r.ok), JSON.stringify(resumed));
  assert.equal(napping.state().index, 1);
  napping.dispose();

  const stranded = fixture();
  await stranded.start();
  const handedTo = stranded.current();
  const stuck = stranded.state();
  stuck.status = "blocked";
  stuck.why = `workflow successor ${handedTo.address} is not ready; the source is kept and no duplicate will be launched.`;
  stuck.pending = { id: "stranded-handoff", source: { ...W.identity(handedTo), pid: serial++, sessionId: `gone-${serial++}` },
    index: 0, cwd: handedTo.cwd, prompt: "passe handoff", started: Date.now(), target: handedTo.address, ready: true };
  W.persist(stuck);
  stranded.sessions().splice(stranded.sessions().indexOf(handedTo), 1);
  const strandedPark = P.ask({ cwd: handedTo.cwd, mode: "park", agent: handedTo.agent, worktree: handedTo.worktree,
    sessionId: handedTo.sessionId, pid: handedTo.pid });
  P.settled(strandedPark.key);
  const settledAgain = await stranded.tick();
  assert.ok(settledAgain.every((r) => r.ok), JSON.stringify(settledAgain));
  assert.equal(stranded.state().pending, undefined, "a handoff whose successor already owns the run is finished, not blocked");
  await stranded.tick();
  assert.equal(stranded.state().status, "parked");
  P.forget(strandedPark.key);
  const wokeAfter = { ...handedTo, pid: handedTo.pid + 5_000_000, sessionId: `woken-after-handoff-${serial++}`,
    address: `${sessionNameFor(stranded.cwd)}:@9400.%9400` } as Session;
  transcript(wokeAfter, "woken after a stranded handoff");
  stranded.sessions().push(wokeAfter);
  await stranded.tick();
  assert.equal(stranded.state().status, "running");
  assert.equal(stranded.state().owner!.sessionId, wokeAfter.sessionId);
  assert.equal(W.phaseDone(wokeAfter, "Research was done.").ok, true);
  stranded.dispose();

  const wokenFirst = fixture();
  await wokenFirst.start();
  const parkedSuccessor = wokenFirst.current();
  const strandedEarly = wokenFirst.state();
  strandedEarly.status = "advancing";
  strandedEarly.pending = { id: "woken-before-settle", source: { ...W.identity(parkedSuccessor), pid: serial++, sessionId: `gone-${serial++}` },
    index: 0, cwd: parkedSuccessor.cwd, prompt: "passe handoff", started: Date.now(), target: parkedSuccessor.address, ready: true };
  W.persist(strandedEarly);
  wokenFirst.sessions().splice(wokenFirst.sessions().indexOf(parkedSuccessor), 1);
  const wokeBeforeSettle = { ...parkedSuccessor, pid: parkedSuccessor.pid + 6_000_000, sessionId: `woken-before-settle-${serial++}`,
    address: `${sessionNameFor(wokenFirst.cwd)}:@9500.%9500` } as Session;
  transcript(wokeBeforeSettle, "woken while the handoff was still pending");
  wokenFirst.sessions().push(wokeBeforeSettle);
  assert.equal(W.handOver(parkedSuccessor, wokeBeforeSettle), false, "the wake cannot take a run whose handoff is pending");
  await wokenFirst.tick();
  assert.equal(wokenFirst.state().pending, undefined);
  await wokenFirst.tick();
  assert.equal(wokenFirst.state().status, "running", "the session woken in the owner's worktree takes the run instead of it being orphaned");
  assert.equal(wokenFirst.state().orphaned, undefined);
  assert.equal(wokenFirst.state().owner!.sessionId, wokeBeforeSettle.sessionId);
  assert.equal(W.phaseDone(wokeBeforeSettle, "Research was done.").ok, true);
  wokenFirst.dispose();

  const shelved = fixture();
  await shelved.start();
  const leaver = shelved.current();
  const left = shelved.sessions();
  left.splice(left.indexOf(leaver), 1);
  await shelved.tick();
  assert.equal(shelved.state().status, "blocked");

  const shelf = A.keep({ key: `binned-${serial++}`, cwd: leaver.cwd, agent: leaver.agent, worktree: leaver.worktree, main: home,
    sessionId: leaver.sessionId, head: "0".repeat(40), headRef: "refs/passe/test", archivedAt: Date.now(), binned: true });
  assert.deepEqual(await shelved.tick(), []);
  assert.equal(shelved.state().status, "parked");
  assert.match(shelved.state().why!, /in the bin; restoring it resumes/);
  assert.equal(shelved.state().orphaned, undefined);
  assert.equal(shelved.spawns().length, 1);

  A.forgetRecord(shelf.key);
  const restored = { ...leaver, pid: leaver.pid + 3_000_000, sessionId: `restored-${serial++}`,
    address: `${sessionNameFor(shelved.cwd)}:@9200.%9200` } as Session;
  transcript(restored, "restored from the bin");
  shelved.sessions().push(restored);
  await shelved.tick();
  assert.equal(shelved.state().status, "running");
  assert.equal(shelved.state().owner!.sessionId, restored.sessionId);
  shelved.dispose();

  const scheduled = fixture();
  await scheduled.start();
  const waiter = scheduled.current();
  const parkedWaiter = P.ask({ cwd: waiter.cwd, mode: "park", agent: waiter.agent, worktree: waiter.worktree,
    sessionId: waiter.sessionId, pid: waiter.pid });
  P.noted(parkedWaiter.key, "Go on once the suite is green.\n");
  P.settled(parkedWaiter.key);
  scheduled.sessions().splice(scheduled.sessions().indexOf(waiter), 1);
  assert.equal(scheduled.state().status, "running");
  const successor = { ...waiter, pid: waiter.pid + 4_000_000, sessionId: `woken-early-${serial++}`,
    address: `${sessionNameFor(scheduled.cwd)}:@9300.%9300` } as Session;
  const wokeEarly = await unpark(P.read(parkedWaiter.key)!, { model: "opus", effort: "high" },
    async () => ({ ok: true, session: successor, reused: false }));
  assert.deepEqual(wokeEarly, { ok: true, note: `${waiter.worktree} is back.` });
  assert.equal(scheduled.state().status, "running");
  assert.equal(scheduled.state().owner!.sessionId, successor.sessionId);
  assert.equal(W.handOver(waiter, { ...successor, sessionId: `stranger-${serial++}` }), false);
  assert.equal(scheduled.state().owner!.sessionId, successor.sessionId);
  scheduled.dispose();

  const stalled = fixture();
  await stalled.start();
  const stalledOwner = stalled.current();
  assert.ok(W.phaseDone(stalledOwner, "Research complete").ok);
  stalledOwner.status = "idle";
  const refusing = { ...stalled.io, validate: () => { throw new Error("the session log is not in the log store."); } };
  assert.equal((await handoffSession(stalledOwner, { advance: true }, refusing)).ok, false);
  assert.equal(stalled.state().blockedBeforeLaunch, true);
  stalled.sessions().splice(stalled.sessions().indexOf(stalledOwner), 1);
  const stalledHeir = { ...stalledOwner, pid: stalledOwner.pid + 4_000_000, sessionId: `woken-stalled-${serial++}`,
    address: `${sessionNameFor(stalled.cwd)}:@9400.%9400`, status: "idle" } as Session;
  transcript(stalledHeir, "woken after the stalled handoff");
  stalled.sessions().push(stalledHeir);
  assert.equal(W.handOver(stalledOwner, stalledHeir), true, "the session woken from the owner inherits a handoff that never launched");
  assert.equal(stalled.state().status, "running");
  assert.equal(stalled.state().blockedBeforeLaunch, undefined);
  await stalled.tick();
  assert.equal(stalled.state().index, 1, "and passe starts the next phase from it");
  stalled.dispose();

  const chooser = fixture();
  await chooser.start();
  const moved = await moveTo(chooser.current(), { model: "sol", effort: "high" }, chooser.io);
  assert.equal(moved.ok, true, JSON.stringify(moved));
  assert.equal(chooser.current().agent, "pi");
  assert.ok(argvOf(chooser.spawns().at(-1)!).join(" ").includes("--model openai-codex/gpt-6.2-sol --thinking high"));
  assert.deepEqual(chooser.state().chosen, { agent: "pi", flags: ["--model", "openai-codex/gpt-6.2-sol", "--thinking", "high"], index: 0 });
  saveMessage(chooser.current(), "Keep researching on Sol.");
  const kept = await handoffSession(chooser.current(), {}, chooser.io);
  assert.equal(kept.ok, true, JSON.stringify(kept));
  assert.equal(chooser.current().agent, "pi");
  assert.ok(argvOf(chooser.spawns().at(-1)!).join(" ").includes("--model openai-codex/gpt-6.2-sol --thinking high"));
  assert.equal(chooser.state().index, 0);
  writeFileSync(W.latch(chooser.state()), "");
  chooser.current().status = "idle";
  const next = await chooser.tick();
  assert.ok(next.every((r) => r.ok), JSON.stringify(next));
  assert.equal(chooser.state().index, 1);
  assert.equal(chooser.state().chosen, undefined);
  assert.equal(chooser.current().agent, harness(chooser.state().phases[1]));
  const restartedAt = chooser.current();
  W.choose(restartedAt, { agent: restartedAt.agent, flags: ["--model", "claude-opus-5-5", "--effort", "max"] });
  assert.deepEqual(W.configuration(chooser.state()), { agent: restartedAt.agent, flags: ["--model", "claude-opus-5-5", "--effort", "max"] });
  W.choose(chooser.expo as Session, { agent: "pi", flags: [] });
  assert.equal(chooser.state().chosen?.agent, restartedAt.agent);
  chooser.dispose();

  const discovered = fixture();
  await discovered.start();
  const candidates = [discovered.state()];
  writeFileSync(W.latch(discovered.state()), "");
  discovered.current().status = "idle";
  const locked = W.lock(discovered.state());
  assert.deepEqual(await tickWorkflows(discovered.sessions(), discovered.io, () => true, candidates), []);
  assert.equal(discovered.spawns().length, 1, "a background candidate does not bypass a held transition lock");
  locked();
  assert.deepEqual(await tickWorkflows(discovered.sessions(), discovered.io, () => false, candidates), []);
  assert.equal(discovered.spawns().length, 1);
  assert.ok((await tickWorkflows(discovered.sessions(), discovered.io, () => true, candidates)).every(one => one.ok));
  assert.equal(discovered.state().index, 1);
  assert.equal(discovered.spawns().length, 2);
  discovered.current().status = "idle";
  await tickWorkflows(discovered.sessions(), discovered.io, () => true, candidates);
  assert.equal(discovered.state().index, 1, "reusing an old discovery result reads the new phase and its own completion latch");
  assert.equal(discovered.spawns().length, 2);
  discovered.dispose();

  for (const change of ["completed", "routing", "removed", "malformed"] as const) {
    const changed = fixture();
    await changed.start();
    const candidates = [changed.state()];
    writeFileSync(W.latch(changed.state()), "");
    changed.current().status = "idle";
    if (change === "removed") rmSync(join(changed.round, "workflow-state.json"));
    else if (change === "malformed") writeFileSync(join(changed.round, "workflow-state.json"), "not json");
    else { const fresh = changed.state(); fresh.status = change; W.persist(fresh); }
    const results = await tickWorkflows(changed.sessions(), changed.io, () => true, candidates);
    assert.equal(changed.spawns().length, 1, `${change} state must not advance from a stale candidate`);
    assert.equal(results.length, change === "malformed" ? 1 : 0);
    changed.dispose();
  }

  const older = fixture();
  await older.start();
  const saved = JSON.parse(readFileSync(join(older.round, "workflow-state.json"), "utf8"));
  saved.owner.tmux = saved.owner.address;
  delete saved.owner.address;
  writeFileSync(join(older.round, "workflow-state.json"), JSON.stringify(saved));
  assert.equal(older.state().owner?.address, older.current().address, "a state written by an older build under the key tmux still names its owner's pane");
  assert.equal("tmux" in older.state().owner!, false);
  older.dispose();

  const early = fixture();
  await early.start();
  assert.match(early.messages.get(early.current().sessionId)!, /passe task done --message <file\.md>/);
  assert.equal(W.phaseDone(early.current(), "Skipped architect.", "implement").ok, true);
  early.current().status = "idle";
  await early.tick();
  assert.equal(early.state().index, 2);
  rmSync(early.cwd, { recursive: true, force: true });
  const goneEnd = await endPhase(early.current(), "Implement done.", undefined, early.io);
  assert.equal(goneEnd.ok, false);
  assert.match(goneEnd.ok ? "" : goneEnd.why, /worktree .* is gone/);
  assert.match(goneEnd.ok ? "" : goneEnd.why, /passe task done --message <file\.md>/);
  assert.equal(existsSync(W.latch(early.state())), false, "missing worktree does not write a phase latch");
  assert.equal(early.state().status, "running", "missing worktree does not block the workflow");
  assert.equal(W.finishFinal(early.expo), undefined);
  assert.equal(W.finishFinal({ ...early.current(), sessionId: "not-owner" })?.keepsHistory, true);
  assert.equal(early.state().status, "running", "only the owner finishes an early workflow");
  assert.equal(W.finishFinal(early.current())?.keepsHistory, true);
  assert.equal(early.state().status, "completed");
  assert.deepEqual(early.state().completed, ["research", "implement"]);
  assert.deepEqual(early.state().skipped, ["architect", "review", "pr", "deploy", "cleanup", "finalize"]);
  assert.equal(existsSync(W.latch(early.state())), true);
  early.dispose();

  const blockedEarly = fixture();
  await blockedEarly.start();
  W.block(blockedEarly.state(), "worktree was removed");
  assert.equal(W.finishFinal(blockedEarly.current())?.keepsHistory, true);
  assert.equal(blockedEarly.state().status, "completed");
  assert.equal(blockedEarly.state().why, undefined);
  assert.deepEqual(blockedEarly.state().completed, ["research"]);
  assert.deepEqual(blockedEarly.state().skipped, ["architect", "implement", "review", "pr", "deploy", "cleanup", "finalize"]);
  blockedEarly.dispose();

  const heirEnds = fixture();
  await heirEnds.start();
  const parkedPane = "session-host/machine/box/11111111-1111-4111-8111-111111111111";
  const wokenPane = "session-host/machine/box/22222222-2222-4222-8222-222222222222";
  const ownerSession = heirEnds.current();
  const hostRun = heirEnds.state();
  hostRun.owner = { ...hostRun.owner!, address: parkedPane };
  W.persist(hostRun);
  W.block(heirEnds.state(), "Could not confirm launch.");
  const heirRecord = (id: string, state: SessionRecord["state"], pane: string, extra: Partial<SessionRecord>) =>
    ({ version: 1, id, origin: "launched", agent: "claude", state, since: 0, run: { worktree: heirEnds.cwd, pane, startedAt: 0 }, ...extra }) as SessionRecord;
  const heirRecords = () => [
    heirRecord("parked-owner", "parked", parkedPane, { harnessId: hostRun.owner!.sessionId }),
    heirRecord("woken-owner", "live", wokenPane, { harnessId: "woken-conversation", previous: "parked-owner" }),
  ];
  const heir = { ...ownerSession, sessionId: "woken-conversation", address: wokenPane };
  W.finishFinal({ ...heir, recordId: "stranger" } as Session, heirRecords);
  assert.equal(heirEnds.state().status, "blocked", "a session not woken from the owner does not end its workflow");
  assert.equal(W.finishFinal({ ...heir, recordId: "woken-owner" } as Session, heirRecords)?.keepsHistory, true);
  assert.equal(heirEnds.state().status, "completed", "ending the task from the session woken after the owner parked completes its blocked workflow");
  heirEnds.dispose();

  const finalGone = fixture();
  await finalGone.start();
  assert.equal(W.phaseDone(finalGone.current(), "Jump straight to finalize.", "finalize").ok, true);
  finalGone.current().status = "idle";
  await finalGone.tick();
  assert.equal(finalGone.state().index, 7);
  rmSync(finalGone.cwd, { recursive: true, force: true });
  const finalResult = await endPhase(finalGone.current(), "All done.", undefined, finalGone.io);
  assert.equal(finalResult.ok && finalResult.final, true, "final phase without --next still asks to finish when the worktree is gone");
  const reopenGone = await endPhase(finalGone.current(), "Reopen implement.", "implement", finalGone.io);
  assert.equal(reopenGone.ok, false, "final phase with --next still requires the worktree");
  assert.match(reopenGone.ok ? "" : reopenGone.why, /passe task done --message <file\.md>/);
  finalGone.dispose();

  await recoverAfterHomeUpgrade();
} finally { rmSync(home, { recursive: true, force: true }); }
console.log("workflow launch settings, eight phases, latches, relay holds, reopened and skipped phases, context handoffs, restart recovery, concurrency and chosen settings passed");

async function recoverAfterHomeUpgrade() {
  const store = join(home, "task");
  const legacy = join(home, ".task");
  renameSync(store, legacy);
  symlinkSync(legacy, store, "dir");
  const running = fixture();
  const sleeping = fixture();
  const cases = [running, sleeping];
  const failure = "the session log is not in the log store.";
  for (const f of cases) {
    assert.ok((await f.start()).ok);
    const run = f.state();
    run.round = realpathSync(run.round);
    run.log = realpathSync(run.log);
    W.persist(run);
    assert.ok(W.phaseDone(f.current(), `Findings for ${run.id}`).ok);
    f.current().status = "idle";
    W.block(f.state(), failure, true);
  }
  const sleeper = sleeping.current();
  const park = P.ask({ cwd: sleeper.cwd, mode: "park", agent: sleeper.agent, worktree: sleeper.worktree,
    sessionId: sleeper.sessionId, pid: sleeper.pid, log: sleeping.state().log });
  P.noted(park.key, "Wake up to continue.");
  P.settled(park.key);
  sleeping.sessions().splice(sleeping.sessions().indexOf(sleeper), 1);

  unlinkSync(store);
  const upgraded = passeHome(home);
  assert.equal(upgraded, join(home, ".passe"));
  symlinkSync(upgraded, store, "dir");
  const reported = new Map<string, Block>();
  const activity = () => blockedWorkflowUpdates(cases.map(f => W.read(join(upgraded, "tasks", f.run.id, "round"))!), reported, path => path);
  const alerts = activity();
  assert.deepEqual(alerts.map(a => [a.state, a.action]), [["attention", "Retry"], ["attention", "Retry"]]);
  assert.ok(alerts.every(a => a.detail?.includes(failure)));
  assert.ok(retryWorkflow(running.round, running.io).ok);
  assert.equal(retryWorkflow(running.round, running.io).ok, false);
  const awakened = { ...sleeper, pid: serial++, sessionId: `woken-${serial++}`,
    address: `${sessionNameFor(sleeper.cwd)}:@9500.%9500` };
  transcript(awakened, "Woken after upgrade");
  const wake = await unpark(P.read(park.key)!, { model: "opus", effort: "high" }, async () => {
    sleeping.sessions().push(awakened);
    return { ok: true, session: awakened, reused: false };
  });
  assert.ok(wake.ok);
  assert.equal(sleeping.state().owner?.sessionId, awakened.sessionId);
  for (const f of cases) {
    await tickWorkflows(f.sessions(), f.io, () => true, [f.state()]);
    await tickWorkflows(f.sessions(), f.io, () => true, [f.state()]);
    const run = f.state();
    assert.equal(run.status, "running", run.why);
    assert.equal(run.index, 1);
    assert.deepEqual(run.completed, ["research"]);
    assert.equal(f.spawns().length, 2);
    assert.ok(f.messages.get(f.current().sessionId)!.includes(`Findings for ${run.id}`));
  }
  assert.deepEqual(activity().map(a => [a.id, a.state]), alerts.map(a => [a.id, "success"]));
  assert.equal(reported.size, 0);
  assert.deepEqual(activity(), []);
}
