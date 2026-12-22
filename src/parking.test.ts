import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import "./fixture-catalog.ts";
import { fork } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Session } from "./line.ts";
import type { Opened, OpenRequest, Runtime } from "./lifecycle.ts";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-parking-")));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { installRequests, relayFixture } = await import("./fixture-requests.ts");
installRequests(process.env.RELAY_QUEUE_DIR);
const waitHost = await import("./waiting.ts");
waitHost.useWakeConditions([relayFixture.wakeCondition]);
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi", "tmux", "session-host");
const { installSessionPlugins } = await import("./fixture-session-plugins.ts");
installSessionPlugins();

const { logOr, park, parkCaller, parkMessage, running, settleParking, unpark, wakeMessage } = await import("./parking.ts");
const messages = await import("../plugins/waiting/messages.ts");
const { waitingApi, waitingSend } = await import("./waiting-host.ts");
const askToParkOnRelay = (one: Session, round: string, later: Parameters<typeof waitingSend>[0]) => relayFixture.askToParkOnRelay(waitingApi(), one, round, waitingSend(later));
const { ask, forget, keyOf, noted, notePath, read, settled } = await import("./parked.ts");
const { claim, idOf, start } = await import("./log.ts");
const { memberships } = await import("./task-history.ts");
const { roundDir } = await import("./paths.ts");

function tree(name: string): string {
  const path = join(home, "development", "worktrees", "passe", name);
  mkdirSync(path, { recursive: true });
  writeFileSync(join(path, ".git"), `gitdir: /somewhere/.git/worktrees/${name}\n`);
  return path;
}

const one = tree("session-parking");
const two = tree("pane-layout");

const session = (cwd: string, sessionId: string, extra: Partial<Session> = {}): Session =>
  ({
    agent: "claude",
    pid: 4_000,
    sessionId,
    cwd,
    name: "?",
    repo: "passe",
    worktree: cwd.split("/").pop()!,
    status: "idle",
    address: "passe:@1.%1",
    first: false,
    steps: [],
    tooFull: false,
    bucket: "idle",
    detail: "turn ended, nothing running",
    ...extra,
  }) as Session;

let sent: [string, string, Session["agent"]][] = [];
const send = async (session: Session, text: string) => {
  sent.push([session.address!, text, session.agent]);
  return { ok: true as const };
};
const refuse = async () => ({ ok: false as const, why: "the pane is gone" });

try {
  const message = parkMessage();
  assert.doesNotMatch(message, /\n/);
  assert.doesNotMatch(message, /```/);
  assert.match(message, /passe park --message <file\.md>/);
  assert.match(message, /log/);
  assert.match(message, /do not reply/i);

  const noPane = await park(session(one, "no-pane", { address: undefined }), send);
  assert.equal(noPane.ok, false);
  assert.match(noPane.ok === false ? noPane.why : "", /no pane/);
  assert.equal(read(keyOf(one)), undefined);

  const held = await park(session(one, "held", { request: { onScreen: false } }), send);
  assert.equal(held.ok, false);
  assert.match(held.ok === false ? held.why : "", /request/);
  assert.equal(read(keyOf(one)), undefined);

  const refused = await park(session(one, "refused"), refuse);
  assert.equal(refused.ok, false);
  assert.match(refused.ok === false ? refused.why : "", /the pane is gone/);
  assert.equal(read(keyOf(one)), undefined);

  sent = [];
  const taskId = "20261001-100000-task-before-move";
  start(taskId, "Keep the original request after moving and parking.");
  claim(one, taskId);
  mkdirSync(roundDir(taskId), { recursive: true });
  writeFileSync(join(roundDir(taskId), "worktree"), two);
  const accepted = join(roundDir(taskId), "accepted.md");
  writeFileSync(accepted, "The original request.\n");
  const asked = await park(session(one, "sid-one", { model: "opus", effort: "xhigh", startedAt: 100 }), send);
  assert.equal(asked.ok, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0]![0], "passe:@1.%1");
  assert.equal(sent[0]![1], parkMessage());
  assert.equal(read(keyOf(one))?.sessionId, "sid-one");
  assert.equal(read(keyOf(one))?.parkedAt, undefined);
  assert.equal(read(keyOf(one))?.effort, "xhigh", "parking keeps the effort the session ran on");
  assert.equal(idOf(read(keyOf(one))!.log!), taskId);
  assert.equal(read(keyOf(one))!.task, accepted, "parking a moved session retains the original request");
  assert.equal(memberships(taskId).sessions[0].model, "opus");
  assert.equal(memberships(taskId).sessions[0].endedAt, undefined);

  const live = session(one, "sid-one");
  assert.deepEqual(await settleParking({ sessions: [live], close: () => ({ ok: true }) }), []);
  assert.equal(read(keyOf(one))?.parkedAt, undefined);
  assert.deepEqual(await settleParking({ sessions: [live], close: () => ({ ok: true }) }), []);
  assert.equal(read(keyOf(one))?.parkedAt, undefined);

  noted(keyOf(one), "Stopped after the store.\n");
  let closed: string[] = [];
  const settledLive = await settleParking({
    sessions: [live],
    close: (s) => {
      closed.push(s.sessionId);
      return { ok: true };
    },
  });
  assert.deepEqual(closed, ["sid-one"]);
  assert.equal(settledLive.length, 1);
  assert.equal(settledLive[0]!.ok, true);
  assert.equal(typeof read(keyOf(one))?.parkedAt, "number");
  assert.equal(memberships(taskId).sessions[0].endedAt, read(keyOf(one))?.parkedAt);

  assert.deepEqual(await settleParking({ sessions: [live], close: () => ({ ok: true }) }), []);

  await park(session(two, "sid-two"), send);
  noted(keyOf(two), "Half done.\n");
  const stuck = await settleParking({
    sessions: [session(two, "sid-two")],
    close: () => ({ ok: false, why: "it would not close" }),
  });
  assert.equal(stuck.length, 1);
  assert.equal(stuck[0]!.ok, false);
  assert.equal(read(keyOf(two))?.parkedAt, undefined);

  const yielded = await settleParking({
    sessions: [session(two, "sid-two")],
    close: () => ({ ok: true }),
  });
  assert.equal(yielded[0]!.ok, true);
  assert.equal(typeof read(keyOf(two))?.parkedAt, "number");

  assert.equal(running(process.pid), true);
  assert.equal(running(0x7fff_fffe), false);

  const three = tree("no-note");
  await park(session(three, "sid-three"), send);
  const still = await settleParking({ sessions: [], close: () => ({ ok: true }), alive: () => true });
  assert.deepEqual(still, []);
  assert.equal(read(keyOf(three))?.parkedAt, undefined);
  const silent = await settleParking({
    sessions: [session(one, "someone-else")],
    close: () => ({ ok: true }),
    alive: () => false,
  });
  assert.equal(silent.length, 1);
  assert.equal(silent[0]!.ok, true);
  assert.match(silent[0]!.ok ? silent[0]!.note : "", /ended before it ran passe park; it is parked without a handoff/);
  assert.equal(typeof read(keyOf(three))?.parkedAt, "number");

  const archiving = tree("being-archived");
  ask({
    cwd: archiving,
    mode: "archive",
    agent: "claude",
    worktree: "being-archived",
    sessionId: "sid-archiving",
    pid: 4_000,
  });
  const untouched = await settleParking({ sessions: [], close: () => ({ ok: true }), alive: () => false });
  assert.deepEqual(untouched, []);
  assert.equal(read(keyOf(archiving))?.parkedAt, undefined);
  const refusedPark = parkCaller(session(archiving, "sid-archiving"), "Parking instead.\n");
  assert.equal(refusedPark.ok, false);
  assert.match(refusedPark.ok ? "" : refusedPark.why, /passe archive --message/);
  assert.equal(read(keyOf(archiving))?.mode, "archive");

  const told = tree("told-to-park");
  const toldRow = session(told, "sid-told");
  sent = [];
  assert.equal((await park(toldRow, send)).ok, true);
  assert.equal(read(keyOf(told))?.notedAt, undefined);
  const empty = parkCaller(toldRow, " \n");
  assert.equal(empty.ok, false);
  assert.equal(read(keyOf(told))?.notedAt, undefined);
  const toldParked = parkCaller(toldRow, "Stopped at the wiring.\n");
  assert.equal(toldParked.ok, true, toldParked.ok ? "" : toldParked.why);
  assert.equal(readFileSync(notePath(keyOf(told)), "utf8"), "Stopped at the wiring.\n");
  assert.equal(typeof read(keyOf(told))?.notedAt, "number");
  assert.equal(read(keyOf(told))?.scheduling, undefined);
  let toldClosed: string[] = [];
  await settleParking({ sessions: [toldRow], close: (s) => { toldClosed.push(s.sessionId); return { ok: true }; } });
  assert.deepEqual(toldClosed, ["sid-told"]);
  assert.equal(typeof read(keyOf(told))?.parkedAt, "number");

  const self = tree("parks-itself");
  const selfRow = session(self, "sid-self");
  assert.equal(parkCaller(selfRow, "Parked in my own words.\n").ok, true);
  assert.equal(read(keyOf(self))?.sessionId, "sid-self");
  assert.equal(typeof read(keyOf(self))?.notedAt, "number");
  assert.deepEqual(sent.length, 1, "a session that parks itself is sent nothing");
  forget(keyOf(self));

  const { cardCondition, cardOwner, pendingCard } = await import("./card-wake.ts");
  const { closeCard } = await import("./cards.ts");
  const { writeAsk, markDeclined, markWorking, writeReply, writeResult } = await import("./ask.ts");
  waitHost.useWakeConditions([cardCondition, relayFixture.wakeCondition]);
  for (const action of ["merge", "decline", "feedback", "failure"]) {
    const cwd = tree("pending-" + action);
    const owner = session(cwd, "sid-" + action);
    const file = writeAsk("merge", owner, "Merge this change?");
    const server = fork(new URL("./session-main.ts", import.meta.url), ["--serve-card"], { detached: true, stdio: "inherit" });
    const exited = once(server, "exit");
    try {
      server.send({ file, cwd, owner: cwd, declinedText: "not yet" });
      for (let n = 0; n < 200 && !pendingCard(owner.sessionId) && server.exitCode === null; n++) await delay(25);
      assert.equal(pendingCard(owner.sessionId)?.server, server.pid);
      assert.equal(pendingCard("different-session"), undefined);
      assert.equal(parkCaller(owner, "Check the decision.", { command: "false", waitingOn: "merge" }).ok, true);
      const record = settled(keyOf(cwd))!;
      assert.equal(cardOwner([record], file)?.cwd, cwd);
      server.disconnect();
      if (action === "merge") await delay(1250);
      assert.equal(cardCondition.status(record), "waiting");
      if (action === "decline") markDeclined(file);
      if (action === "feedback") writeReply(file, "Please fix the test");
      if (action === "merge" || action === "failure") markWorking(file);
      closeCard(file);
      if (action === "merge" || action === "failure") {
        assert.equal(cardCondition.status(record), "waiting");
        writeResult(file, action === "merge" ? { ok: true, note: "Merged #7" } : { ok: false, why: "Head changed" });
      }
      assert.equal((await exited)[0], 0);
      const waiting = waitHost.waiting()!;
      const ready = await waiting.check({ now: Date.now(), records: [record] });
      assert.equal(ready.length, 1);
      assert.equal(waiting.startsAtOnce(ready[0]), true);
      assert.match(wakeMessage(record), action === "merge" ? /Merged #7/ : action === "decline" ? /not yet/ : action === "feedback" ? /Please fix the test/ : /Head changed/);
      assert.deepEqual(await waiting.check({ now: Date.now(), records: ready }), []);
    } finally {
      if (server.exitCode === null) server.kill();
      forget(keyOf(cwd));
    }
  }
  waitHost.useWakeConditions([relayFixture.wakeCondition]);

  const book = join(home, "task", "tasks", "a-book", "log");
  mkdirSync(book, { recursive: true });
  const bare = ask({
    cwd: one,
    mode: "park",
    agent: "claude",
    worktree: "session-parking",
    sessionId: "sid-wake",
    pid: 4_000,
    log: book,
  });
  const plain = wakeMessage(bare);
  assert.doesNotMatch(plain, /transcript list/);
  assert.match(plain, /passe handoff\./);
  assert.match(plain, new RegExp(book));
  assert.match(plain, new RegExp(notePath(bare.key).replaceAll(".", "\\.")));
  assert.match(plain, /is the instruction the parked session left/);

  const transcript = join(home, "transcript.jsonl");
  writeFileSync(transcript, JSON.stringify({ type: "user", message: { role: "user", content: "start here" } }) + "\n");
  const chained = wakeMessage({ ...bare, transcript });
  assert.match(chained, /Prior sessions transcript list \(oldest→newest\)/);
  assert.match(chained, new RegExp(notePath(bare.key).replaceAll(".", "\\.")));

  let launched: OpenRequest[] = [];
  const launch = async (request: OpenRequest): Promise<Opened> => {
    launched.push(request);
    return { ok: true, session: session(request.cwd, "fresh"), reused: false };
  };

  const gone = await unpark({ ...bare, cwd: join(home, "nowhere") }, { model: "opus", effort: "high" }, launch);
  assert.equal(gone.ok, false);
  assert.match(gone.ok === false ? gone.why : "", /not there any more/);
  assert.equal(launched.length, 0);

  const failed = await unpark(bare, { model: "opus", effort: "high" }, async () => ({ ok: false, why: "no pane was free" }));
  assert.equal(failed.ok, false);
  assert.equal(read(bare.key)?.key, bare.key);

  noted(bare.key, "Pick up at the wiring.\n");
  const woken = await unpark(bare, { model: "astra", effort: "xhigh" }, launch);
  assert.equal(woken.ok, true, woken.ok ? "" : woken.why);
  assert.equal(launched.length, 1);
  assert.equal(launched[0]!.cwd, one);
  assert.equal(launched[0]!.agent, "pi");
  assert.deepEqual(launched[0]!.flags, ["--model", "openai-codex/gpt-6.2-astra", "--thinking", "xhigh"]);
  assert.equal(launched[0]!.log, book);
  assert.deepEqual(launched[0]!.previous, { agent: "claude", sessionId: "sid-wake" });
  assert.equal(launched[0]!.message, wakeMessage(bare));
  assert.equal(read(bare.key), undefined);
  assert.equal(readFileSync(notePath(bare.key), "utf8"), "Pick up at the wiring.\n");

  const removedClaimed = tree("removed-claimed");
  const claimedTask = "20261130-110100-removed-claimed";
  const claimedLog = start(claimedTask, "Claimed log survives worktree deletion.");
  claim(removedClaimed, claimedTask);
  rmSync(removedClaimed, { recursive: true, force: true });
  assert.equal(logOr(session(removedClaimed, "sid-claimed-gone")), claimedLog);

  const removedRound = tree("removed-round");
  const roundTask = "20261130-110200-removed-round";
  const roundLog = start(roundTask, "Round log survives worktree deletion.");
  mkdirSync(roundDir(roundTask), { recursive: true });
  writeFileSync(join(roundDir(roundTask), "worktree"), removedRound);
  rmSync(removedRound, { recursive: true, force: true });
  assert.equal(logOr(session(removedRound, "sid-round-gone")), roundLog);

  const replaced = tree("replaced-by-successor");
  const replacedKey = keyOf(replaced);
  await askToParkOnRelay(session(replaced, "sid-old", { agent: "pi", request: { onScreen: false, round: "20261201-121428-stale" } }), "20261201-121428-stale", send);
  assert.equal(read(replacedKey)?.sessionId, "sid-old");
  const discarded = await settleParking({
    sessions: [session(replaced, "sid-new", { agent: "claude" })],
    close: () => ({ ok: true }),
    alive: () => false,
  });
  assert.deepEqual(discarded, []);
  assert.equal(read(replacedKey), undefined, "an un-noted pending park is discarded when another session is live in the same worktree");

  const movedRelay = tree("moved-relay");
  const movedRelayKey = keyOf(movedRelay);
  await askToParkOnRelay(session(movedRelay, "sid-moved-relay", { request: { onScreen: false, round: "20261201-121428-first" } }), "20261201-121428-first", send);
  assert.equal(read(movedRelayKey)?.wake !== undefined && "relay" in read(movedRelayKey)!.wake!, true);
  assert.deepEqual(await settleParking({
    sessions: [session(movedRelay, "sid-moved-relay", { request: { onScreen: false, round: "20261201-131038-second" } })],
    close: () => ({ ok: true }),
  }), []);
  assert.equal(read(movedRelayKey), undefined, "a pending relay park is discarded once the live session opens a newer relay");

  const answeredRelay = tree("answered-relay");
  const answeredRelayKey = keyOf(answeredRelay);
  const answeredRound = "20261201-121428-answered";
  mkdirSync(join(home, answeredRound), { recursive: true });
  writeFileSync(join(home, answeredRound, "meta.json"), JSON.stringify({ id: answeredRound, accepted: new Date().toISOString() }));
  writeFileSync(join(home, answeredRound, "sent.md"), "Question\n");
  writeFileSync(join(home, answeredRound, "accepted.md"), "Question\n");
  await askToParkOnRelay(session(answeredRelay, "sid-answered", { request: { onScreen: false, round: answeredRound } }), answeredRound, send);
  assert.deepEqual(await settleParking({
    sessions: [session(answeredRelay, "sid-answered", { status: "busy", request: undefined })],
    close: () => ({ ok: true }),
  }), []);
  assert.equal(read(answeredRelayKey)?.sessionId, "sid-answered", "a busy session finishing its park turn keeps its request park record");
  assert.deepEqual(await settleParking({
    sessions: [session(answeredRelay, "sid-answered", { status: "idle", request: undefined })],
    close: () => ({ ok: true }),
  }), []);
  assert.equal(read(answeredRelayKey), undefined, "an idle session with no relay drops a pending park for an already-answered relay");

  const { openSession } = await import("./lifecycle.ts");
  const { adapterFor } = await import("./multiplexer-plugins.ts");
  const { pluginsDir } = await import("./plugins.ts");
  const { hostAddress } = await import("./session-host.ts");
  const { recordDir, recordsAt } = await import("./session-record.ts");
  const cwd = tree("provider-retry");
  const parked = ask({ cwd, mode: "park", agent: "pi", worktree: "provider-retry", sessionId: "before", pid: 4000 });
  noted(parked.key, "Continue here.");
  settled(parked.key);
  rmSync(join(home, "task", "init.ts"));
  useFixturePlugins(process.env.RELAY_QUEUE_DIR!, "claude", "tmux", "session-host");
  const plugin = join(pluginsDir(), "mock");
  mkdirSync(plugin, { recursive: true });
  writeFileSync(join(plugin, "index.ts"), "export {};");
  writeFileSync(join(plugin, "harness.ts"), `
    import { existsSync } from "node:fs";
    export const harnessPlugin = {
      version: 1, resumeBy: "transcript", matches: () => false,
      model: { id: "pi", label: "Mock", pattern: ".+", efforts: ["high"], effortFlag: "--thinking" },
      launch() {
        const driver = ${JSON.stringify(join(plugin, "passe-session-driver.ts"))};
        if (!existsSync(driver)) throw new Error("mock could not provide a session driver.");
        return { argv: ["node", driver], env: {} };
      }
    };
  `);
  const host = adapterFor("session-host");
  assert.ok(host.kind === "run");
  const original = { ...host };
  const sessions: Session[] = [];
  const io: Runtime = {
    sessions: () => sessions, backend: () => "session-host", validate: path => path,
    tmux: () => assert.fail(), received: () => assert.fail(), cont: () => assert.fail(),
    inPane: () => "running", sleep: async () => {}, timeout: 0,
  };
  const wake = () => unpark(read(parked.key)!, { model: "astra", effort: "high" }, request => openSession(request, io));
  try {
    host.allocate = () => hostAddress(randomUUID());
    host.inspect = () => ({ phase: "unknown-run" });
    host.launch = (address, tree, argv, env) => {
      const [record] = recordsAt(tree);
      assert.equal(record.run.pane, address);
      assert.equal(record.state, "starting");
      assert.equal(env.PASSE_SESSION, record.id);
      assert.equal(env.PASSE_SESSION_DIR, recordDir(record.id));
      assert.equal(env.RELAY_SESSION, record.id);
      assert.equal(argv[1], join(plugin, "passe-session-driver.ts"));
      const ready = { phase: "ready" as const, ready: true, pid: 4001 };
      sessions.push(session(tree, "after", { agent: "pi", address, host: ready, pid: ready.pid }));
      return ready;
    };
    assert.deepEqual(await wake(), { ok: false, why: "mock could not provide a session driver." });
    assert.deepEqual(recordsAt(cwd), []);
    assert.equal(sessions.length, 0);
    assert.ok(read(parked.key)?.parkedAt);
    assert.equal(readFileSync(notePath(parked.key), "utf8"), "Continue here.");
    writeFileSync(join(plugin, "passe-session-driver.ts"), "export {};");
    const retried = await wake();
    assert.ok(retried.ok, JSON.stringify(retried));
    assert.equal(sessions.length, 1);
    assert.deepEqual(recordsAt(cwd).map(record => record.state), ["live"]);
    assert.equal(read(parked.key), undefined);
  } finally {
    Object.assign(host, original);
  }

  console.log("ok   parking");
} catch (e) {
  console.error(e);
  process.exit(1);
}
