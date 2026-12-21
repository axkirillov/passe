import type { PastRequest, RequestAnswer } from "./plugin-api.ts";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Session } from "./line.ts";

import { when } from "./when.ts";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-task-history-")));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { installRequests, relayFixture } = await import("./fixture-requests.ts");
installRequests(process.env.RELAY_QUEUE_DIR);
const waitHost = await import("./waiting.ts");
waitHost.useWakeConditions([relayFixture.wakeCondition]);
const { endSession, memberships, rememberSession, taskHistory, taskIdFor } = await import("./task-history.ts");
const { claim, dir, start } = await import("./log.ts");
const { conversationsDir, roundDir } = await import("./paths.ts");
const { keep, forget } = await import("./archived.ts");
const park = await import("./parked.ts");
const { opened } = await import("./about.ts");

try {
  const id = "20261001-100000-improve-passe";
  const log = start(id, "Keep the thread across handoffs.");
  const tree = join(home, "first");
  const nextTree = join(home, "second");
  for (const cwd of [tree, nextTree]) {
    mkdirSync(cwd);
    writeFileSync(join(cwd, ".git"), "gitdir: /private/repo/.git/worktrees/test\n");
    claim(cwd, id);
  }
  mkdirSync(roundDir(id), { recursive: true });
  writeFileSync(join(roundDir(id), "accepted.md"), "Original words, not the latest agent summary.\n");
  writeFileSync(join(roundDir(id), "worktree"), tree);
  const first = { agent: "claude", sessionId: "one", cwd: tree, model: "opus", effort: "high", startedAt: 100 } as Session;
  const second = { agent: "pi", sessionId: "two", cwd: nextTree, model: "sol", effort: "max", startedAt: 210,
    address: "second:@2.%2", bucket: "needsYou", pr: { number: 23, url: "https://example.com/pr/23" } } as Session;
  rememberSession(id, first, "/first.jsonl", undefined, 100);
  rememberSession(id, first, "/first.jsonl", undefined, 110);
  endSession(id, first, 200);
  rememberSession(id, second, "/second.jsonl", first, 220);
  assert.equal(memberships(id).sessions.length, 2);
  const resumed = { ...second, cwd: tree, model: "astra" };
  rememberSession(id, resumed, "/moved-second.jsonl", second, 230);
  const recorded = memberships(id).sessions.find(row => row.sessionId === "two")!;
  assert.deepEqual(recorded.worktrees, [nextTree, tree]);
  assert.deepEqual(recorded.transcripts, ["/second.jsonl", "/moved-second.jsonl"]);
  assert.deepEqual(recorded.previous, { agent: "claude", sessionId: "one" });
  assert.equal(recorded.startedAt, 210);
  assert.equal(recorded.model, "astra");

  const alias = join(home, "alias");
  symlinkSync(nextTree, alias);
  assert.equal(taskIdFor({ cwd: alias }), id);
  const relay = (name: string, at: number, taskPath: string): PastRequest => ({ id: name, dir: "/unused", document: name, openedAt: at, taskPath });
  const rounds = [relay("first-answer", 150, tree), relay("before-task", 50, tree), relay("second-answer", 250, alias),
    relay("same-basename", 250, join(home, "another", "second"))];
  const history = taskHistory(id, [second], rounds);
  assert.equal(history.original, "Original words, not the latest agent summary.\n");
  assert.deepEqual(history.sessions.map(row => row.sessionId), ["one", "two"]);
  assert.equal(history.sessions[0].state, "earlier session");
  assert.equal(history.sessions[1].state, "needsYou");
  assert.equal(history.sessions[1].pr?.number, 23);
  assert.deepEqual(history.requests.map(row => row.id), ["first-answer", "second-answer"]);
  assert.equal(history.sessions[0].openable, undefined, "a transcript that is not on disk cannot be handed off from");
  const kept = join(home, "one.jsonl");
  writeFileSync(kept, "");
  rememberSession(id, first, kept, undefined, 120);
  endSession(id, first, 200);
  assert.equal(taskHistory(id, [second], rounds).sessions[0].openable, true);
  assert.equal(taskHistory(id, [second], rounds).sessions[1].openable, undefined, "a live conversation is not opened again");
  assert.equal(taskHistory(id, [{ ...second, cwd: tree }], rounds).sessions[0].openable, undefined, "a live session in its tree blocks it");

  const { key } = park.ask({ mode: "park", cwd: tree, worktree: "first", agent: first.agent, sessionId: first.sessionId, pid: 12, log });
  const parkedRow = (live: Session[] = []) => taskHistory(id, live, []).sessions.find(row => row.sessionId === first.sessionId)!;
  const at = Date.now() + 60_000;
  park.scheduleOn(key, { at });
  assert.equal(parkedRow().schedule, undefined, "a pending park is not available to wake");
  park.settled(key);
  assert.equal(parkedRow().state, "scheduled");
  assert.deepEqual(parkedRow().schedule, { key, label: `wake at ${when(at)}` });
  assert.equal(parkedRow([{ ...second, cwd: tree }]).schedule, undefined, "another live conversation occupies the worktree");
  assert.equal(parkedRow([{ ...first, cwd: nextTree }]).schedule, undefined, "the conversation itself is already live elsewhere");
  park.scheduleOn(key, { command: "false", waitingOn: "CI" });
  assert.equal(parkedRow().state, "waiting");
  assert.deepEqual(parkedRow().schedule, { key, label: "Waiting for CI" });
  park.checked(key, at, true);
  assert.deepEqual(parkedRow().schedule, { key, label: "ready to wake: CI" });
  park.scheduleOn(key, { relay: "reply", document: "Release notes" });
  assert.deepEqual(parkedRow().schedule, { key, label: "waits for your answer in the relay window Release notes" });
  park.unschedule(key);
  assert.equal(parkedRow().state, "parked");
  assert.equal(parkedRow().schedule, undefined);
  park.forget(key);

  keep({ key: "archived-two", cwd: nextTree, main: home, worktree: "second", agent: "pi", sessionId: "two",
    log, head: "abc", headRef: "refs/passe/archive/abc", archivedAt: 300 });
  rmSync(nextTree, { recursive: true });
  const archived = taskHistory(id, [], [relay("first-answer", 150, tree)]);
  const shelved = archived.sessions.find(row => row.sessionId === "two")!;
  assert.equal(shelved.state, "archived");
  assert.equal(shelved.openable, undefined, "an archived conversation is restored, not opened");
  forget("archived-two");
  keep({ key: "closed-two", cwd: nextTree, main: home, worktree: "second", agent: "pi", sessionId: "two",
    log, head: "abc", headRef: "refs/passe/archive/abc", archivedAt: 300, binned: true });
  const closed = taskHistory(id, [], []).sessions.find(row => row.sessionId === "two")!;
  assert.equal(closed.binned, true);
  assert.equal(closed.openable, true, "a conversation closed into the bin can be opened");
  assert.equal(taskHistory(id, [{ ...second, sessionId: "three", cwd: tree }], []).sessions.find(row => row.sessionId === "two")!.openable, undefined,
    "a live session in its tree blocks it");
  forget("closed-two");
  assert.equal(taskHistory(id, [], []).sessions.length, 2, "membership survives deletion of the archive record and worktree");

  const otherId = "20261001-120000-another-task";
  start(otherId, "A separate task.");
  claim(tree, otherId);
  assert.deepEqual(taskHistory(id, [], [relay("new-task-answer", 500, tree)]).requests, [], "reused worktree does not give the older task new requests");
  assert.equal(taskHistory(otherId, [], []).sessions.length, 0, "recorded membership does not follow a reassigned worktree");
  assert.throws(() => taskHistory("../escape", [], []), /invalid/);
  assert.throws(() => rememberSession(id, { ...first, sessionId: "" }), /invalid/);
  const sameIdOtherHarness = { ...first, agent: "pi" as const };
  rememberSession(id, sameIdOtherHarness, "/pi-one.jsonl", undefined, 600);
  assert.equal(memberships(id).sessions.length, 3, "agent and conversation together define identity");
  const legacyId = "20261001-130000-legacy-task";
  const legacyBook = start(legacyId, "An older task with no membership records.");
  claim(tree, legacyId);
  mkdirSync(roundDir(legacyId), { recursive: true });
  writeFileSync(join(roundDir(legacyId), "worktree"), tree);
  const began = opened(legacyId).getTime();
  keep({ key: "legacy", cwd: tree, main: home, worktree: "first", agent: "claude", sessionId: "legacy",
    log: legacyBook, head: "abc", headRef: "refs/passe/archive/legacy", archivedAt: began + 100 });
  const legacy = taskHistory(legacyId, [], [relay("before-legacy", began - 1, tree), relay("legacy-answer", began + 50, tree)]);
  assert.equal(legacy.sessions[0].inferred, true);
  assert.equal(legacy.sessions[0].state, "archived");
  assert.deepEqual(legacy.requests.map(row => row.id), ["legacy-answer"]);
  claim(tree, otherId);
  assert.deepEqual(taskHistory(legacyId, [], [relay("reused-legacy-tree", began + 200, tree)]).requests, []);
  forget("legacy");

  const file = join(conversationsDir(id), "claude", "one.json");
  const sound = JSON.parse(readFileSync(file, "utf8"));
  writeFileSync(file, JSON.stringify({ ...sound, previous: { agent: "unknown", sessionId: "bad" } }));
  assert.equal(memberships(id).warnings.length, 0, "history survives removal of a harness plugin");
  writeFileSync(file, JSON.stringify({ ...sound, previous: { agent: "bad/id", sessionId: "bad" } }));
  assert.equal(memberships(id).warnings.length, 1);
  writeFileSync(file, JSON.stringify({ ...sound, endedAt: "not a timestamp" }));
  assert.equal(memberships(id).warnings.length, 1);
  writeFileSync(file, "{broken");
  assert.equal(memberships(id).warnings.length, 1);
  assert.throws(() => rememberSession(id, first));
  assert.equal(readFileSync(file, "utf8"), "{broken", "a damaged membership is never silently overwritten");
  assert.ok(existsSync(log));
  console.log("ok   durable task membership, cross-harness continuity, moves, archive survival, scoped requests and corruption reporting");
} finally {
  rmSync(home, { recursive: true, force: true });
}
