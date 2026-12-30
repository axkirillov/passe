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
import { fileURLToPath } from "node:url";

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
    now: () => 1_000,
  });
  assert.equal(stuck.length, 1);
  assert.equal(stuck[0]!.ok, false);
  assert.equal(read(keyOf(two))?.parkedAt, undefined);

  assert.deepEqual(await settleParking({ sessions: [session(two, "sid-two")], close: () => assert.fail("retried at once"), now: () => 5_999 }), []);
  assert.equal((await settleParking({ sessions: [session(two, "sid-two")], close: () => ({ ok: false, why: "still busy" }), now: () => 6_000 })).length, 1);
  assert.deepEqual(await settleParking({ sessions: [session(two, "sid-two")], close: () => assert.fail("the second wait is longer"), now: () => 15_999 }), []);

  const yielded = await settleParking({
    sessions: [session(two, "sid-two")],
    close: () => ({ ok: true }),
    now: () => 16_000,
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

  const { cardCondition, cardLine, cardOwner, cardsOf, closeCardsOf, pendingCard } = await import("./card-wake.ts");
  const { cardNews, closedUnanswered, readCardRecord, recordOutcome, readOutcome, tellingWith, told: markTold } = await import("./card-outcome.ts");
  const { closeCard } = await import("./cards.ts");
  const { queueCard, unqueueCard } = await import("./card-queue.ts");
  const { writeAsk, markDeclined, markWorking, writeReply, writeResult } = await import("./ask.ts");
  waitHost.useWakeConditions([cardCondition, relayFixture.wakeCondition]);
  const until = async (what: string, met: () => boolean) => {
    for (let n = 0; n < 400 && !met(); n++) await delay(25);
    assert.ok(met(), what);
  };
  const module = (name: string) => new URL(name, import.meta.url);
  const askFromChild = (file: string, cwd: string) => fork(module("./fixture-ask-card.ts"), [file, cwd, fileURLToPath(module("./session-main.ts"))], { stdio: "inherit" });

  for (const action of ["merge", "decline", "feedback", "failure", "killed", "ended"]) {
    const cwd = tree("pending-" + action);
    const owner = session(cwd, "sid-" + action);
    const file = writeAsk("merge", owner, "Merge this change?");
    const asker = askFromChild(file, cwd);
    try {
      await until("the card opens", () => !!pendingCard(owner.sessionId));
      const server = readCardRecord(file).server!;
      assert.equal(pendingCard(owner.sessionId)?.server, server);
      assert.equal(pendingCard("different-session"), undefined);
      assert.match(cardsOf(owner).map(cardLine).join(), /merge card “Merge this change\?”: on screen/);
      queueCard(file);
      assert.match(cardsOf(owner).map(cardLine).join(), /in the queue until the user opens it/);
      unqueueCard(file);
      const onCard = action === "decline";
      assert.equal(parkCaller(owner, "Check the decision.", onCard ? undefined : { command: "false", waitingOn: "merge" }).ok, true);
      const record = settled(keyOf(cwd))!;
      assert.equal(!!record.wake && "card" in record.wake, onCard, "a session keeps the condition it asked for");
      assert.equal(cardOwner([record], file)?.cwd, cwd);
      const left = once(asker, "exit");
      asker.kill("SIGKILL");
      await left;
      await delay(1250);
      assert.equal(running(server), true, "the card outlives the command that asked");
      assert.equal(readOutcome(file), undefined);
      const waiting = waitHost.waiting()!;
      assert.deepEqual(await waiting.check({ now: Date.now(), records: [record] }), []);
      if (!onCard) assert.match(wakeMessage(record), /on screen, waiting for an answer/);
      if (action === "decline") markDeclined(file);
      if (action === "feedback") writeReply(file, "Please fix the test");
      if (action === "merge" || action === "failure") markWorking(file);
      if (action === "killed") process.kill(server, "SIGKILL");
      else if (action === "ended") closeCardsOf(owner);
      else closeCard(file);
      if (action === "merge" || action === "failure") {
        await delay(500);
        assert.equal(readOutcome(file), undefined);
        writeResult(file, action === "merge" ? { ok: true, note: "Merged #7" } : { ok: false, why: "Head changed" });
      }
      await until("the server stops", () => !running(server));
      cardsOf(owner);
      const ready = await waiting.check({ now: Date.now(), records: [read(keyOf(cwd))!] });
      assert.equal(ready.length, 1);
      assert.equal(waiting.startsAtOnce(ready[0]!), true);
      const said = { merge: /Merged #7/, decline: /not yet/, feedback: /Please fix the test/, failure: /Head changed/, killed: /closed without an answer/, ended: /closed without an answer/ }[action]!;
      assert.match(wakeMessage(record), said);
      if (action === "killed" || action === "ended") assert.equal(readOutcome(file), closedUnanswered);
      assert.deepEqual(cardNews(), [file]);
      markTold([file]);
      if (!onCard) assert.doesNotMatch(wakeMessage(record), said, "an outcome is told once");
      assert.match(cardsOf(owner).map(cardLine).join(), said);
      assert.deepEqual(await waiting.check({ now: Date.now(), records: ready }), []);
    } finally {
      asker.kill("SIGKILL");
      closeCardsOf(owner);
      markTold([file]);
      forget(keyOf(cwd));
    }
  }

  const answered = session(tree("answered-in-place"), "sid-answered-in-place");
  const inPlace = writeAsk("merge", answered, "Merge this change?");
  const reader = askFromChild(inPlace, answered.cwd);
  const readerLeft = once(reader, "exit");
  await until("the card opens", () => !!pendingCard(answered.sessionId));
  markWorking(inPlace);
  closeCard(inPlace);
  writeResult(inPlace, { ok: false, why: "Head changed" });
  assert.equal((await readerLeft)[0], 1, "the command that asked reports the outcome");
  assert.deepEqual(cardNews(), [], "the command that asked has told the session");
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

  const failLaunch = async () => ({ ok: false as const, why: "no pane was free" });
  await unpark(bare, { model: "opus", effort: "high" }, failLaunch, { text: "CI is green." });
  assert.deepEqual(read(bare.key)?.message, { text: "CI is green." }, "a failed wake keeps the message");
  assert.match(wakeMessage(read(bare.key)!), /The user woke this session with the message below\. .*\n\nCI is green\.$/);
  await unpark(bare, { model: "opus", effort: "high" }, failLaunch, { text: "Check the deploy.", from: "passe/audit" });
  assert.match(wakeMessage(read(bare.key)!), /Message from the session in passe\/audit, sent with passe unpark\. That session wrote it; the user did not type it\.\n\nCheck the deploy\.$/);
  await unpark(bare, { model: "opus", effort: "high" }, failLaunch, { text: " " });
  assert.equal(read(bare.key)?.message, undefined, "an empty message clears the saved one");

  const closedCard = writeAsk("merge", session(one, "sid-wake"), "Merge this change?");
  writeFileSync(`${closedCard}.persistent`, JSON.stringify({ cwd: one }));
  recordOutcome(closedCard, "Merged #7\n");
  assert.deepEqual(cardNews(), [closedCard]);
  const newsAtLaunch: string[][] = [];
  const launchMessages: string[] = [];
  const failWithCard = async (request: OpenRequest) => {
    newsAtLaunch.push(cardNews());
    launchMessages.push(request.message ?? "");
    return { ok: false as const, why: "no pane was free" };
  };
  await unpark(bare, { model: "opus", effort: "high" }, failWithCard);
  assert.deepEqual(newsAtLaunch, [[]], "a card outcome in the opening message is not also pasted while the session starts");
  assert.match(launchMessages[0]!, /Merged #7/);
  assert.deepEqual(cardNews(), [closedCard], "a failed wake keeps the outcome to tell");
  await assert.rejects(tellingWith([closedCard], async () => { throw new Error("launch broke"); }), /launch broke/);
  assert.deepEqual(cardNews(), [closedCard], "a launch that throws keeps the outcome to tell");
  assert.equal((await tellingWith([closedCard], async () => ({ ok: true }))).ok, true);
  assert.deepEqual(cardNews(), [], "a started session has been told the outcome");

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
    host.allocateAsync = host.launchAsync = undefined;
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
