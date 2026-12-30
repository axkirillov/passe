import "./fixture-harness-host.ts";
import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import "./fixture-catalog.ts";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { sessionNameFor } from "./multiplexer.ts";
import { readProcesses, type Session } from "./line.ts";
import type { InPane, Runtime } from "./lifecycle.ts";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-lifecycle-")));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { installRequests, relayFixture } = await import("./fixture-requests.ts");
installRequests(process.env.RELAY_QUEUE_DIR);
const waitHost = await import("./waiting.ts");
waitHost.useWakeConditions([relayFixture.wakeCondition]);
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi", "tmux");
const { agentUnder, flagsCarried, handoffSession, launchCommand, openSession } = await import("./lifecycle.ts");
const { bornSize, paneField } = await import("./fixture-tmux.ts");
const { specIn } = await import("./fixture-pane-command.ts");
const specOf = (call: readonly string[]) => specIn(call.at(-1)!)!;
const { astraSpec } = await import("./fixture-pi-astra.ts");
const astra = astraSpec()!;
const { piSettingsFile } = await import("../plugins/pi/paths.ts");
const { roundDir, roundIdOf } = await import("./paths.ts");
const { transcriptFile } = await import("../plugins/claude/transcript.ts");
const { claimed, open: logFor } = await import("./log.ts");
const { memberships } = await import("./task-history.ts");
const { taskRounds } = await import("./paths.ts");
const { slug } = await import("./about.ts");
const { installSessionPlugins } = await import("./fixture-session-plugins.ts");
const { messagePath, saveMessage } = await import("./continuation.ts");
const { ensureRecord, recordOfSession } = await import("./record-steps.ts");
const { beginLeaving, changeState, updateRecord } = await import("./session-record.ts");
const { ask, forget, keyOf, read: readParked, scheduleOn } = await import("./parked.ts");
const leavePane = (pane: string | undefined) => { const record = ensureRecord(source); updateRecord(record.id, { leftPane: pane }, { cause: "test", by: "window" }); };
const cwd = join(home, "target");
const from = join(home, "source");
const targetSession = sessionNameFor(cwd);
mkdirSync(cwd); mkdirSync(from);
writeFileSync(join(cwd, ".git"), "gitdir: /somewhere/.git/worktrees/target\n");
writeFileSync(join(from, ".git"), "gitdir: /somewhere/.git/worktrees/source\n");
const source = { agent: "claude", pid: 101, sessionId: "old", cwd: from, address: `${sessionNameFor(from)}:@1.%1`, worktree: "source", status: "busy" } as Session;
const next = { ...source, pid: 102, sessionId: "new", cwd, address: `${targetSession}:@2.%2` };
const transcript = transcriptFile(source.sessionId, source.cwd);
mkdirSync(dirname(transcript), { recursive: true });
writeFileSync(transcript, JSON.stringify({ type: "user", message: { role: "user", content: "the task" } }) + "\n");
const lastTurn = [{ type: "tool_use", id: "handoff", name: "Bash", input: { command: "passe handoff" } }];
appendFileSync(transcript, JSON.stringify({ type: "assistant", message: { role: "assistant", content: lastTurn } }) + "\n");
const log = logFor(from);
const originalRound = roundDir(claimed(from)!);
mkdirSync(originalRound, { recursive: true });
writeFileSync(join(originalRound, "accepted.md"), "The original task survives every handoff.\n");
const prepared = "# Handoff\n\nKeep the source alive until the successor is ready.\n";
saveMessage(source, prepared);
writeFileSync(join(log, "handoff.md"), "Ignore this old log message.");

function fake(successor = next): { io: Runtime; calls: string[][] } {
  const calls: string[][] = [];
  let launched = false;
  return {
    calls,
    io: {
      validate: (cwd) => cwd,
      received: () => true,
      cont: (pid) => { calls.push(["cont", String(pid)]); },
      inPane: () => "running", backend: () => "tmux", timeout: 0,
      sleep: async () => {},
      sessions: () => launched ? [source, successor] : [source],
      tmux: (args) => {
        calls.push(args);
        if (args[0] === "has-session") throw new Error("not there");
        if (args[0] === "new-session" || args[0] === "new-window") { launched = true; return `${targetSession}:@2.%2`; }
        if (args[0] === "display-message") {
          const asked = args[args.indexOf("-t") + 1];
          const pane = launched && asked === `${targetSession}:@2.%2` ? "%2" : "%1";
          return [pane, ...args.at(-1)!.split(" ").slice(1).map(() => "1")].join(" ");
        }
        return "";
      },
    },
  };
}
try {
  const unplugged = fake();
  const refused = await handoffSession(source, { cwd }, unplugged.io);
  assert.equal(refused.ok, false);
  if (!refused.ok) assert.match(refused.why, /needs a handoff plugin/);
  assert.deepEqual(unplugged.calls, []);
  installSessionPlugins();
  const ok = fake();
  const observe = ok.io.sessions;
  let competing = true;
  ok.io.sessions = () => {
    if (competing) {
      competing = false;
      const child = [
        'import { openSession } from "./src/lifecycle.ts";',
        'const result = await openSession({ cwd: process.argv[1], agent: "claude" }, { validate: path => path, sessions: () => [] });',
        'if (result.ok || !result.why.includes("already running")) throw new Error(JSON.stringify(result));',
      ].join("\n");
      execFileSync(process.execPath, ["--input-type=module", "-e", child, cwd], { stdio: "pipe" });
    }
    return observe();
  };
  const moved = await handoffSession(source, { cwd, flags: ["--model", "opus", "--effort", "max"] }, ok.io);
  assert.equal(moved.ok, true);
  assert.equal(competing, false);
  assert.equal(ok.calls.filter(call => call[0] === "new-session").length, 1);
  const { allRecords, readJournal: journalOf } = await import("./session-record.ts");
  const handedOff = allRecords().find((record) => record.harnessId === source.sessionId && record.run.pid === source.pid)!;
  assert.equal(handedOff.state, "ended");
  assert.deepEqual(journalOf(handedOff.id).map((line) => line.to), ["live", "leaving", "leaving", "ended"]);
  assert.equal(recordOfSession(source), undefined);
  assert.equal(claimed(cwd), claimed(from));
  const spawn = ok.calls.find((a) => a[0] === "new-session")!;
  assert.ok(specOf(spawn).argv.join(" ").includes("--model opus --effort max"));
  const members = memberships(claimed(from)!).sessions;
  assert.deepEqual(members.map(member => member.sessionId).sort(), ["new", "old"]);
  assert.deepEqual(members.find(member => member.sessionId === "new")!.previous, { agent: "claude", sessionId: "old" });
  assert.ok(members.find(member => member.sessionId === "old")!.endedAt);
  const message = specOf(spawn).argv.at(-1)!;
  assert.match(message, /Prior sessions transcript list[\s\S]*Your log is/);
  assert.ok(message.includes(join(originalRound, "accepted.md")), "ordinary handoffs retain the original request");
  const list = JSON.parse(message.match(/Prior sessions transcript list \(oldest→newest\): ("(?:\\.|[^"\\])*")/)![1]);
  assert.deepEqual(JSON.parse(readFileSync(list, "utf8")), [transcript]);
  assert.ok(!message.includes(transcript));
  assert.ok(message.includes(prepared.trim()));
  assert.doesNotMatch(message, /Last agent turn|tool_use|Ignore this old log message/);
  assert.deepEqual(ok.calls.at(-1), ["kill-pane", "-t", source.address]);
  assert.deepEqual(ok.calls.slice(-2), [["cont", String(source.pid)], ["kill-pane", "-t", source.address]]);
  assert.ok(existsSync(transcript));
  const { nameOf, rename } = await import("./rename.ts");
  const occupiedTree = join(home, "occupied");
  mkdirSync(occupiedTree);
  writeFileSync(join(occupiedTree, ".git"), "gitdir: /somewhere/.git/worktrees/occupied\n");
  logFor(occupiedTree);
  const oldTask = claimed(occupiedTree)!;
  const priorHistory = memberships(oldTask);
  rename(occupiedTree, "Existing session");
  rename(from, "Incoming session");
  const occupied = await handoffSession(source, { cwd: occupiedTree }, { ...fake().io, sessions: () => [source, { ...next, cwd: occupiedTree }] });
  assert.equal(occupied.ok, false);
  assert.equal(claimed(occupiedTree), oldTask);
  assert.equal(nameOf(occupiedTree), "Existing session");
  assert.deepEqual(memberships(oldTask), priorHistory);
  rename(from, "");
  rename(occupiedTree, "");

  const nextTranscript = transcriptFile(next.sessionId, cwd);
  mkdirSync(dirname(nextTranscript), { recursive: true });
  writeFileSync(nextTranscript, JSON.stringify({ type: "user", message: { role: "user", content: message } }) + "\n");
  const third = { ...next, agent: "pi" as const, pid: 103, sessionId: "third", address: `${targetSession}:@3.%3` };
  let secondLaunched = false;
  const secondCalls: string[][] = [];
  const secondRuntime: Runtime = {
    ...ok.io,
    sessions: () => secondLaunched ? [next, third] : [next],
    tmux: (args) => {
      secondCalls.push(args);
      if (args[0] === "has-session") return "";
      if (args[0] === "new-window") { secondLaunched = true; return third.address; }
      return "";
    },
  };
  assert.equal((await handoffSession(next, { agent: "pi" }, secondRuntime)).ok, true);
  const secondMessage = specOf(secondCalls.find(args => args[0] === "new-window")!).argv.at(-1)!;
  assert.ok(secondMessage.includes(join(originalRound, "accepted.md")), "a later cross-harness handoff retains the original task");
  assert.deepEqual(memberships(claimed(cwd)!).sessions.find(member => member.sessionId === "third")!.previous,
    { agent: "claude", sessionId: "new" });
  assert.deepEqual(secondCalls.at(-1), ["kill-pane", "-t", next.address]);
  rmSync(messagePath(source));
  saveMessage({ ...source, sessionId: "previous-session" }, prepared);
  const stale = fake();
  assert.equal((await handoffSession(source, { cwd }, stale.io)).ok, true);
  const staleMessage = specOf(stale.calls.find((a) => a[0] === "new-session")!).argv.at(-1)!;
  assert.ok(!staleMessage.includes(prepared));
  assert.doesNotMatch(staleMessage, /Last agent turn|tool_use|Ignore this old log message/);
  assert.equal(readFileSync(join(log, "handoff.md"), "utf8"), "Ignore this old log message.");
  const windowless = fake();
  const lostItsWindow = { ...source, address: undefined };
  const retiredWithoutWindow = await handoffSession(source, { cwd }, { ...windowless.io, sessions: () => {
    const launched = windowless.calls.some((a) => a[0] === "new-session");
    return launched ? [lostItsWindow, next] : [source];
  } });
  assert.equal(retiredWithoutWindow.ok, true, "a source that lost its window does not block the finished handoff");
  assert.match((retiredWithoutWindow as { note: string }).note, new RegExp(`pid ${source.pid}.*no window`));
  assert.equal(windowless.calls.some((a) => a[0] === "kill-pane" || a[0] === "cont"), false);
  mkdirSync(messagePath(source));
  const unreadable = fake();
  assert.equal((await handoffSession(source, { cwd }, unreadable.io)).ok, false);
  assert.deepEqual(unreadable.calls, []);
  rmSync(messagePath(source), { recursive: true });
  let worktreesCreated = 0;
  const createWorktree = () => { worktreesCreated++; return cwd; };
  const heldByRequest = await handoffSession({ ...source, request: {} as Session["request"] }, { cwd: createWorktree }, fake().io);
  assert.equal(heldByRequest.ok, false);
  const leftOver = recordOfSession(source);
  if (leftOver?.state === "leaving") {
    assert.equal(leftOver.leaving?.step, "successor-ready", "a source left running without a window keeps its handoff step");
    changeState(leftOver.id, "live", { cause: "test", by: "command" });
  }
  const underWay = ensureRecord(source);
  const began = beginLeaving(underWay.id, { intent: "handoff", within: 60_000, by: "command", exclusive: true }, { cause: "test", by: "command" });
  assert.equal(began.ok, true);
  const heldByLock = await handoffSession(source, { cwd: createWorktree }, fake().io);
  assert.equal(heldByLock.ok, false);
  assert.match((heldByLock as { why: string }).why, /a handoff is already under way/);
  changeState(underWay.id, "live", { cause: "test", by: "command" });
  assert.equal(worktreesCreated, 0);
  for (const bad of [{ ...next, status: "starting" }, { ...next, cwd: from }, { ...next, agent: "pi" as const }, { ...next, address: "other:@2.%2" }]) {
    const fixture = fake(bad);
    const failed = await handoffSession(source, { cwd }, fixture.io);
    assert.equal(failed.ok, false);
    assert.equal(fixture.calls.some((a) => a[0] === "kill-pane"), false);
    const spawns = fixture.calls.filter((a) => a[0] === "new-session").length;
    assert.equal((await handoffSession(source, { cwd }, fixture.io)).ok, false);
    assert.equal(fixture.calls.filter((a) => a[0] === "new-session").length, spawns);
    assert.equal(recordOfSession(source)?.leftPane, `${targetSession}:@2.%2`);
    assert.equal(recordOfSession(source)?.state, "live");
    leavePane(undefined);
  }
  leavePane(`${targetSession}:@9.%9`);
  const afterClosedPane = fake();
  assert.equal((await handoffSession(source, { cwd }, afterClosedPane.io)).ok, true, "a closed successor pane that tmux answers for with another pane does not block the retry");
  leavePane(undefined);

  const parkKey = keyOf(source.cwd);
  ask({ mode: "park", cwd: source.cwd, agent: source.agent, worktree: source.worktree, sessionId: source.sessionId, pid: source.pid, scheduling: true });
  scheduleOn(parkKey, { relay: "20261201-121428-stale-relay" });
  const blockedParkHandoff = await handoffSession({ ...source, request: {} as Session["request"] }, { cwd }, fake().io);
  assert.equal(blockedParkHandoff.ok, false);
  assert.equal(readParked(parkKey)?.sessionId, source.sessionId, "a handoff that does not start keeps the pending park");
  const clearedParkHandoff = await handoffSession(source, { cwd }, fake().io);
  assert.equal(clearedParkHandoff.ok, true);
  assert.equal(readParked(parkKey), undefined, "a completed handoff cancels the source's pending park");
  ask({ mode: "park", cwd: source.cwd, agent: source.agent, worktree: source.worktree, sessionId: "someone-else", pid: 999 });
  assert.equal((await handoffSession(source, { cwd }, fake().io)).ok, true);
  assert.equal(readParked(parkKey)?.sessionId, "someone-else", "a handoff does not cancel another session's pending park");
  forget(parkKey);
  const fallsBack = (pane: string) => () => `${pane} 4242`;
  assert.equal(paneField(fallsBack("%2"), `${targetSession}:@2.%2`, "#{pane_pid}"), "4242");
  assert.equal(paneField(fallsBack("%1"), `${targetSession}:@2.%2`, "#{pane_pid}"), undefined);
  const failing = (stderr: string) => () => { throw Object.assign(new Error("tmux failed"), { stderr }); };
  assert.equal(paneField(failing("no server running on /tmp/tmux-501/default"), `${targetSession}:@2.%2`, "#{pane_pid}"), undefined);
  assert.equal(paneField(failing("can't find pane: %2"), `${targetSession}:@2.%2`, "#{pane_pid}"), undefined);
  assert.throws(() => paneField(failing(""), `${targetSession}:@2.%2`, "#{pane_pid}"), /tmux failed/, "a tmux call that timed out says nothing about the pane");
  assert.equal(paneField(fallsBack("%2"), "target:handoff", "#{pane_pid}"), undefined);
  const missingPrompt = fake();
  missingPrompt.io.received = () => false;
  assert.equal((await handoffSession(source, { cwd }, missingPrompt.io)).ok, false);
  assert.equal(missingPrompt.calls.some((a) => a[0] === "kill-pane"), false);
  leavePane(undefined);
  const stalled = fake();
  const dialog = Array.from({ length: 16 }, (_, n) => `line ${n + 1}`).concat(["  ❯ 1. Continue", ""]).join("\n");
  stalled.io.received = () => false;
  const plainTmux = stalled.io.tmux;
  stalled.io.tmux = (args) => { const out = plainTmux(args); return args[0] === "capture-pane" ? dialog : out; };
  const stopped = await handoffSession(source, { cwd }, stalled.io);
  assert.equal(stopped.ok, false);
  assert.deepEqual(stalled.calls.find((a) => a[0] === "capture-pane"), ["capture-pane", "-p", "-t", `${targetSession}:@2.%2`]);
  assert.match((stopped as { why: string }).why, /stopped on:/);
  assert.match((stopped as { why: string }).why, /1\. Continue/);
  assert.equal((stopped as { why: string }).why.includes("line 5"), false);
  leavePane(undefined);
  const switching = fake({ ...next, agent: "pi" });
  assert.equal((await handoffSession(source, { cwd, agent: "pi", flags: ["--model", "openai-codex/gpt-6.2-astra"] }, switching.io)).ok, true);
  assert.ok(specOf(switching.calls.find((a) => a[0] === "new-session")!).argv.join(" ").includes("--model openai-codex/gpt-6.2-astra"));
  assert.ok(specOf(switching.calls.find((a) => a[0] === "new-session")!).argv.includes(join(dirname(import.meta.dirname), "agent", "pi", "index.ts")));
  const binding = switching.calls.find(a => a[0] === "set-option")!;
  assert.deepEqual(binding.slice(0, 5), ["set-option", "-p", "-t", next.address, "@passe_transcript"]);
  assert.ok(specOf(switching.calls.find(a => a[0] === "new-session")!).argv.includes(binding[5]!));
  assert.equal(ok.calls.some(a => a[0] === "set-option"), false);
  const resumedPi = fake({ ...next, agent: "pi" });
  const resumeFile = join(home, "resume transcript.jsonl");
  assert.equal((await openSession({ cwd, agent: "pi", resume: resumeFile, resumeId: next.sessionId }, resumedPi.io)).ok, true);
  assert.deepEqual(resumedPi.calls.find(args => args[0] === "set-option"), ["set-option", "-p", "-t", next.address, "@passe_transcript", resumeFile]);
  const resumed = fake({ ...next, sessionId: "old" });
  assert.equal((await handoffSession(source, { cwd, resume: true }, resumed.io)).ok, true);
  assert.equal(readFileSync(transcriptFile("old", cwd), "utf8"), readFileSync(transcript, "utf8"));
  const noOverwrite = fake({ ...next, sessionId: "old" });
  assert.equal((await handoffSession(source, { cwd, resume: true }, noOverwrite.io)).ok, false);
  assert.equal(noOverwrite.calls.length, 0);
  const existing = fake();
  existing.io.sessions = () => [next];
  assert.equal((await openSession({ cwd, agent: "claude", resume: "new" }, existing.io)).ok, true);
  assert.equal(existing.calls.length, 0);
  assert.equal((await openSession({ cwd, agent: "claude", resume: "unrelated" }, existing.io)).ok, false);
  const checkout = join(home, "checkout");
  const landing = join(home, "landing");
  mkdirSync(join(checkout, ".git"), { recursive: true });
  mkdirSync(landing);
  writeFileSync(join(landing, ".git"), "gitdir: /somewhere/.git/worktrees/landing\n");
  const factory = { ...source, cwd: checkout } as Session;
  const factoryTranscript = transcriptFile(factory.sessionId, factory.cwd);
  mkdirSync(dirname(factoryTranscript), { recursive: true });
  writeFileSync(factoryTranscript, JSON.stringify({ type: "user", message: { role: "user", content: "started in the checkout" } }) + "\n");
  const arrived = { ...next, cwd: landing, address: `${sessionNameFor(landing)}:@2.%2` } as Session;
  let up = false;
  const out: Runtime = {
    validate: (at) => at,
    received: () => true,
    cont: () => {},
    inPane: () => "running", backend: () => "tmux", timeout: 0,
    sleep: async () => {},
    sessions: () => up ? [factory, arrived] : [factory],
    tmux: (args) => {
      if (args[0] === "has-session") throw new Error("not there");
      if (args[0] === "new-session" || args[0] === "new-window") { up = true; return `${sessionNameFor(landing)}:@2.%2`; }
      return "";
    },
  };
  const landed = await handoffSession(factory, { cwd: landing }, out);
  if (!landed.ok) throw new Error(landed.why);
  assert.equal(landed.ok, true);
  assert.equal(claimed(landing), slug(landing));
  assert.equal(claimed(checkout), undefined);
  assert.throws(() => logFor(checkout), /is not a worktree/);

  const asking = (answers: Record<string, string>) =>
    (args: string[]) => { if (args[0]! in answers) return answers[args[0]!]!; throw new Error("no server"); };
  assert.deepEqual(bornSize(asking({ "list-clients": "191x53\n120x40" })), ["-x", "191", "-y", "53"]);
  assert.deepEqual(bornSize(asking({ "list-clients": "", "list-windows": "80x24\n191x52" })), ["-x", "191", "-y", "52"]);
  assert.deepEqual(bornSize(asking({ "list-windows": "0x0\nxx\n" })), []);
  assert.deepEqual(bornSize(asking({})), []);

  leavePane(undefined);
  const sized = fake();
  const bare = sized.io.tmux;
  sized.io.tmux = (args) => { const out = bare(args); return args[0] === "list-clients" ? "191x53" : out; };
  assert.equal((await handoffSession(source, { cwd }, sized.io)).ok, true);
  const born = sized.calls.find((a) => a[0] === "new-session")!;
  assert.deepEqual(born.slice(born.indexOf("-x"), born.indexOf("-x") + 4), ["-x", "191", "-y", "53"]);
  assert.equal(sized.calls.some((a) => a[0] === "new-window"), false);

  const row = (extra: Partial<Session>) => ({ ...source, ...extra }) as Session;
  assert.deepEqual(flagsCarried(row({ agent: "pi" }), "pi"), []);
  const onAstra = row({ agent: "pi", model: "gpt-6.2-astra", provider: "openai-codex", effort: "high" });
  assert.deepEqual(flagsCarried(onAstra, "pi"), ["--model", astra, "--thinking", "high"]);
  assert.deepEqual(flagsCarried(onAstra, "claude"), ["--effort", "high"]);
  assert.deepEqual(flagsCarried(row({ agent: "pi", model: "gpt-6.2-astra" }), "pi"), ["--model", "gpt-6.2-astra"]);
  writeFileSync(piSettingsFile(), JSON.stringify({ defaultProvider: "openai-codex", defaultModel: "gpt-6.2-sol" }));
  assert.deepEqual(flagsCarried(row({ agent: "pi", model: "gpt-6.2-sol" }), "pi"), ["--model", "openai-codex/gpt-6.2-sol"]);
  assert.deepEqual(flagsCarried(row({ agent: "pi", model: "gpt-6.2-astra" }), "pi"), ["--model", "gpt-6.2-astra"]);
  assert.deepEqual(flagsCarried(row({ agent: "pi", model: "gpt-6.2-astra", effort: "minimal" }), "claude"), []);
  assert.deepEqual(flagsCarried(row({ agent: "pi", model: "gpt-6.2-astra", effort: "minimal" }), "pi"), ["--model", "gpt-6.2-astra", "--thinking", "minimal"]);
  const piLaunch = launchCommand({ cwd, agent: "pi", resume: "/tmp/session.jsonl", log: "/tmp/note's.md" });
  assert.deepEqual(specIn(piLaunch)!.argv.slice(0, 3), ["pi", "--session", "/tmp/session.jsonl"]);
  assert.ok(!piLaunch.includes("note"), "the pane runs the agent alone; the log is not opened in it");

  const slow = join(home, "slow");
  mkdirSync(slow);
  writeFileSync(join(slow, ".git"), "gitdir: /somewhere/.git/worktrees/slow\n");
  const booting = (panes: InPane[], readyAfter = Infinity, timeout = 60_000): Runtime => {
    let polls = -1;
    let launched = false;
    return {
      ...fake().io,
      timeout,
      sleep: async () => {},
      sessions: () => launched && ++polls >= readyAfter ? [{ ...next, cwd: slow, address: `${sessionNameFor(slow)}:@3.%3` }] : [],
      inPane: () => panes[Math.min(polls, panes.length - 1)] ?? "running",
      tmux: (args) => {
        if (args[0] === "has-session") throw new Error("not there");
        if (args[0] === "new-session") { launched = true; commands.push(args.join(" ")); return `${sessionNameFor(slow)}:@3.%3`; }
        return "";
      },
    };
  };
  const commands: string[] = [];
  const late = await openSession({ cwd: slow, agent: "claude" }, booting(["absent", "running"], 40));
  assert.equal(late.ok, true, "a Claude still booting past the old 30 s is waited for");
  const died = await openSession({ cwd: slow, agent: "claude" }, booting(["absent", "running", "running", "absent"]));
  assert.equal(died.ok, false);
  if (!died.ok) assert.match(died.why, /exited before it reported ready/);
  const gone = await openSession({ cwd: slow, agent: "claude" }, booting(["running", "closed"]));
  assert.equal(gone.ok, false);
  if (!gone.ok) assert.match(gone.why, new RegExp(`pane ${sessionNameFor(slow)}:@3\\.%3 closed before it reported ready`));
  const stuck = await openSession({ cwd: slow, agent: "claude" }, booting(["absent"], Infinity, 20));
  assert.equal(stuck.ok, false, "an agent never seen is waited for until the ceiling, then reported as today");
  if (!stuck.ok) assert.match(stuck.why, /did not report ready within 0\.02s/);

  const { recordsAt, readJournal, recordDir } = await import("./session-record.ts");
  const launches = recordsAt(slow);
  assert.deepEqual(launches.map((one) => one.state), ["live", "lost", "lost", "lost"], "every launch leaves a record: live when found, lost when the launch failed");
  assert.deepEqual([launches[0]!.origin, launches[0]!.agent, launches[0]!.harnessId, launches[0]!.run.pid, launches[0]!.run.pane], ["launched", "claude", next.sessionId, next.pid, `${sessionNameFor(slow)}:@3.%3`]);
  assert.deepEqual(readJournal(launches[0]!.id).map((line) => [line.from, line.to, line.cause]), [[null, "starting", "launched"], ["starting", "starting", "pane opened"], ["starting", "live", "found by scan at launch"]]);
  assert.match(launches[1]!.reason!, /exited before it reported ready/, "a failed launch keeps why in the record");
  assert.ok(commands[0]!.includes(`PASSE_SESSION=${launches[0]!.id}`), "the session is told its record id");
  assert.ok(commands[0]!.includes(`PASSE_SESSION_DIR=${recordDir(launches[0]!.id)}`), "and the folder its report goes in");

  const parents = new Map([[10, 1], [11, 10], [12, 11], [20, 1]]);
  const args = new Map([[10, "nvim +Claude"], [11, "/bin/zsh"], [12, "/opt/bin/claude --session-id x"], [20, "pi --session-id y"]]);
  assert.equal(agentUnder(10, "claude", parents, args), true);
  assert.equal(agentUnder(10, "pi", parents, args), false);
  assert.equal(agentUnder(20, "pi", parents, args), true);
  const listed = readProcesses(["   10     1 Ss       /bin/zsh", "   11    10 S+       claude --session-id x"].join("\n"));
  assert.equal(agentUnder(10, "claude", listed.parents, listed.args), true, "an agent is found in a padded ps listing");
} finally { rmSync(home, { recursive: true, force: true }); }
console.log("handoff readiness, source preservation, context, carried flags, promotion, resume, born size, and deduplication passed");
