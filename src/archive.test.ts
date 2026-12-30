import "./fixture-catalog.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { rmdirSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-archive-")));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { installSessionPlugins } = await import("./fixture-session-plugins.ts");
installSessionPlugins();
process.env.GIT_AUTHOR_NAME = "passe Test";
process.env.GIT_AUTHOR_EMAIL = "test@passe.invalid";
process.env.GIT_COMMITTER_NAME = "passe Test";
process.env.GIT_COMMITTER_EMAIL = "test@passe.invalid";

const { archive, archiveCaller, archiveMessage, archiveParked, askToEndAgain, chaseEnds, discardArchive, endChaseMs, saidAboutStash, settleArchiving, unarchive, wakeMessage } = await import("./archive.ts");
const { retainCheckout } = await import("./archive-checkout.ts");
const { parkCaller } = await import("./parking.ts");
const { all: allArchived, notePath: archivedNotePath, read: readArchived, refFor } = await import("./archived.ts");
const { ask, keyOf, noted, notePath, read: readRequest, scheduleOn, settled: stamp, waiting } = await import("./parked.ts");
const { binary } = await import("./git.ts");
const { slug, taskOf } = await import("./about.ts");
const { idOf } = await import("./log.ts");
const { memberships } = await import("./task-history.ts");

import type { Session } from "./line.ts";
import type { Archived } from "./archived.ts";
import type { Opened, OpenRequest } from "./lifecycle.ts";

const git = binary();
if (!git) {
  console.log("skip  no git on this machine");
  process.exit(0);
}

const at = (cwd: string, ...args: string[]) =>
  execFileSync(git, ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const quiet = (cwd: string, ...args: string[]) => {
  try { execFileSync(git!, ["-C", cwd, ...args], { stdio: "ignore" }); return true; }
  catch { return false; }
};

const main = join(home, "repos", "demo");
const trees = join(home, "trees");

function tree(name: string, dirty = true): string {
  const path = join(trees, name);
  at(main, "worktree", "add", "-b", `feat/${name}`, path);
  if (dirty) {
    writeFileSync(join(path, "tracked.txt"), `changed in ${name}\n`);
    writeFileSync(join(path, "loose.txt"), `untracked in ${name}\n`);
  }
  return realpathSync(path);
}

const session = (cwd: string, sessionId: string, extra: Partial<Session> = {}): Session =>
  ({
    agent: "claude",
    pid: 4_000,
    sessionId,
    cwd,
    name: "?",
    repo: "demo",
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

const archivedKeyOf = (cwd: string) => slug(taskOf(cwd));

try {
  mkdirSync(main, { recursive: true });
  at(main, "init", "-b", "main");
  at(main, "config", "commit.gpgsign", "false");
  writeFileSync(join(main, "tracked.txt"), "one\n");
  writeFileSync(join(main, "shared.txt"), "base\n");
  at(main, "add", "-A");
  at(main, "commit", "-m", "first");

  const message = archiveMessage();
  assert.doesNotMatch(message, /\n/);
  assert.doesNotMatch(message, /```/);
  assert.match(message, /passe archive --message <file\.md>/);
  assert.match(message, /log/);
  assert.match(message, /worktree is taken away/);
  assert.match(message, /do not reply/i);
  console.log("ok   the ask is one line, names the note, and tells the agent the tree is going");

  const one = tree("work");

  const noPane = await archive(session(one, "no-pane", { address: undefined }), send);
  assert.equal(noPane.ok, false);
  assert.match(noPane.ok === false ? noPane.why : "", /no pane/);
  assert.equal(readRequest(keyOf(one)), undefined);

  const held = await archive(session(one, "held", { request: { onScreen: false } }), send);
  assert.equal(held.ok, false);
  assert.match(held.ok === false ? held.why : "", /request/);
  assert.equal(readRequest(keyOf(one)), undefined);

  const refused = await archive(session(one, "refused"), refuse);
  assert.equal(refused.ok, false);
  assert.match(refused.ok === false ? refused.why : "", /the pane is gone/);
  assert.equal(readRequest(keyOf(one)), undefined);
  console.log("ok   no pane, an unanswered request and a refused send all leave no request behind");

  const uncertainTree = tree("uncertain");
  const uncertainRow = session(uncertainTree, "uncertain");
  const uncertain = await archive(uncertainRow, async () => ({ ok: false, uncertain: true, why: "The write was not confirmed." }), true);
  assert.ok(!uncertain.ok && uncertain.uncertain && /still waiting/.test(uncertain.why));
  assert.equal(readRequest(keyOf(uncertainTree))?.binned, true);
  assert.equal(existsSync(uncertainTree), true);
  assert.equal(archiveCaller(uncertainRow, "The delayed handoff note.").ok, true);
  assert.equal((await settleArchiving({ sessions: [uncertainRow], close: () => ({ ok: true }) }))[0]?.ok, true);
  const uncertainArchive = readArchived(archivedKeyOf(uncertainTree))!;
  assert.equal(uncertainArchive.binned, true);
  await discardArchive(uncertainArchive);

  sent = [];
  const asked = await archive(session(one, "sid-one", { model: "opus", startedAt: 100 }), send);
  assert.equal(asked.ok, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0]![0], "passe:@1.%1");
  assert.equal(sent[0]![1], archiveMessage());
  assert.equal(readRequest(keyOf(one))?.mode, "archive");
  assert.equal(readRequest(keyOf(one))?.sessionId, "sid-one");
  const taskId = idOf(readRequest(keyOf(one))!.log!)!;
  assert.equal(memberships(taskId).sessions.find(one => one.sessionId === "sid-one")!.model, "opus");
  assert.equal(memberships(taskId).sessions.find(one => one.sessionId === "sid-one")!.endedAt, undefined);
  assert.deepEqual(waiting("park"), [], "an archive is not waiting to be parked");
  assert.equal(waiting("archive").length, 1);
  console.log("ok   asking writes an archive request the parking side does not answer to");

  const live = session(one, "sid-one");
  assert.deepEqual(await settleArchiving({ sessions: [live], close: () => ({ ok: true }) }), []);
  assert.deepEqual(await settleArchiving({ sessions: [live], close: () => ({ ok: true }) }), []);
  assert.equal(existsSync(one), true);
  console.log("ok   nothing settles while the session is alive and the note is still blank");

  noted(keyOf(one), "Stopped at the store.\nThe card is next.\n");

  const stuck = await settleArchiving({
    sessions: [live],
    close: () => ({ ok: false, why: "it would not close" }),
    now: () => 1_699_999_000_000,
  });
  assert.deepEqual(await settleArchiving({ sessions: [live], close: () => assert.fail("retried at once"), now: () => 1_699_999_004_999 }), []);
  assert.equal(stuck.length, 1);
  assert.equal(stuck[0]!.ok, false);
  assert.match(stuck[0]!.ok ? "" : stuck[0]!.why, /would not close/);
  assert.equal(existsSync(one), true, "the session keeps its worktree");
  assert.equal(readRequest(keyOf(one))?.mode, "archive", "the request stands, so it can settle later");
  assert.equal(allArchived().length, 0, "nothing was written into the archived store");
  assert.equal(quiet(main, "rev-parse", "--verify", refFor(archivedKeyOf(one), "head")), false);
  assert.equal(quiet(main, "rev-parse", "--verify", refFor(archivedKeyOf(one), "stash")), false);
  console.log("ok   a session that will not close keeps its tree, and the refs the capture pinned are let go");

  const closed: string[] = [];
  const key = archivedKeyOf(one);
  const settled = await settleArchiving({
    sessions: [live],
    close: (s) => { closed.push(s.sessionId); return { ok: true }; },
    now: () => 1_700_000_000_000,
  });
  assert.deepEqual(closed, ["sid-one"]);
  assert.equal(settled.length, 1);
  assert.equal(settled[0]!.ok, true);
  assert.match(settled[0]!.ok ? settled[0]!.note : "", /its worktree and its branch are gone/);
  assert.equal(settled[0]!.ok && settled[0]!.quiet, true, "a clean archive stays out of live Activity");
  assert.equal(existsSync(one), false, "the worktree is torn down");
  assert.equal(readRequest(keyOf(one)), undefined, "the transient request is dropped");

  const record = readArchived(key)!;
  assert.ok(record, "a durable record is kept");
  assert.equal(memberships(taskId).sessions.find(one => one.sessionId === "sid-one")!.endedAt, record.archivedAt);
  assert.equal(memberships(taskId).sessions.find(one => one.sessionId === "sid-one")!.startedAt, 100);
  assert.equal(record.cwd, one);
  assert.equal(record.main, main);
  assert.equal(record.branch, "feat/work");
  assert.equal(record.sessionId, "sid-one");
  assert.equal(record.archivedAt, 1_700_000_000_000);
  assert.ok(record.stash, "the uncommitted work went into a stash");
  assert.equal(record.headRef, refFor(key, "head"));
  assert.equal(record.stashRef, refFor(key, "stash"));
  assert.equal(record.note, "Stopped at the store. The card is next.");
  assert.equal(quiet(main, "rev-parse", "--verify", record.headRef), true);
  assert.equal(quiet(main, "rev-parse", "--verify", record.stashRef!), true);
  assert.equal(quiet(main, "show-ref", "--verify", "--quiet", "refs/heads/feat/work"), false, "the branch goes with the tree");
  assert.equal(at(main, "stash", "list").trim(), "", "the shared stash stack was never touched");
  console.log("ok   a settled archive tears the tree down, takes the branch, and pins the commit and the stash");

  assert.deepEqual(await settleArchiving({ sessions: [], close: () => ({ ok: true }) }), [], "it settles once");

  const raced = tree("raced");
  await archive(session(raced, "sid-raced"), send);
  noted(keyOf(raced), "Racing.\n");
  const racing = { sessions: [], close: () => ({ ok: true }), alive: () => false };
  const [first, second] = await Promise.all([settleArchiving(racing), settleArchiving(racing)]);
  assert.deepEqual([...first!, ...second!].map((r) => r.ok), [true], "two overlapping settlements archive it once");
  const racedRecord = readArchived(archivedKeyOf(raced))!;
  assert.equal(existsSync(raced), false);
  assert.equal(quiet(main, "rev-parse", "--verify", racedRecord.headRef), true);
  assert.equal(quiet(main, "rev-parse", "--verify", racedRecord.stashRef!), true, "and the stash it saved stays pinned");
  console.log("ok   overlapping settlements of one request archive it once and keep its refs");

  const two = tree("gone-first");
  const twoSession = session(two, "sid-two");
  await archive(twoSession, send);
  const twoTaskId = idOf(readRequest(keyOf(two))!.log!)!;
  noted(keyOf(two), "Half done.\n");
  rmSync(two, { recursive: true, force: true });
  const closedGone: string[] = [];
  const lost = await settleArchiving({
    sessions: [twoSession],
    close: (s) => { closedGone.push(s.sessionId); return { ok: true }; },
    alive: () => false,
    now: () => 1_750_000_000_000,
  });
  assert.equal(lost.length, 1);
  assert.equal(lost[0]!.ok, true, lost[0]!.ok ? "" : lost[0]!.why);
  assert.match(lost[0]!.ok ? lost[0]!.note : "", /repository could not be found/);
  assert.deepEqual(closedGone, ["sid-two"], "a missing worktree with an unresolvable repo still closes its session");
  assert.equal(memberships(twoTaskId).sessions.find(one => one.sessionId === "sid-two")!.endedAt, 1_750_000_000_000);
  assert.equal(readRequest(keyOf(two)), undefined, "the request is dropped after closing");
  assert.equal(readArchived(archivedKeyOf(two)), undefined);
  at(main, "worktree", "prune");
  console.log("ok   a missing worktree whose repo cannot be found still closes the session and ends task history");

  const places = { root: join(home, "worktrees"), repos: join(home, "repos") };
  const missingRepoTree = join(places.root, "demo", "removed-before-archive");
  at(main, "worktree", "add", "-b", "feat/removed-before-archive", missingRepoTree);
  const missingReal = realpathSync(missingRepoTree);
  const missingSession = session(missingReal, "sid-missing");
  await archive(missingSession, send);
  const missingTaskId = idOf(readRequest(keyOf(missingReal))!.log!)!;
  rmSync(missingReal, { recursive: true, force: true });
  at(main, "worktree", "prune");
  noted(keyOf(missingReal), "Worktree was already removed.\n");
  const closedMissing: string[] = [];
  const settledMissing = await settleArchiving({
    sessions: [missingSession],
    close: (s) => { closedMissing.push(s.sessionId); return { ok: true }; },
    now: () => 1_760_000_000_000,
    places,
  });
  assert.equal(settledMissing.length, 1);
  assert.equal(settledMissing[0]!.ok, true, settledMissing[0]!.ok ? "" : settledMissing[0]!.why);
  assert.match(settledMissing[0]!.ok ? settledMissing[0]!.note : "", /worktree was already gone/);
  assert.deepEqual(closedMissing, ["sid-missing"]);
  assert.equal(memberships(missingTaskId).sessions.find(one => one.sessionId === "sid-missing")!.endedAt, 1_760_000_000_000);
  const missingRecord = readArchived(archivedKeyOf(missingReal))!;
  assert.ok(missingRecord, "a missing worktree with a known repo is archived");
  assert.equal(missingRecord.fromTip, true);
  assert.equal(missingRecord.main, main);
  assert.equal(missingRecord.note, "Worktree was already removed.");
  assert.ok(missingRecord.log);
  assert.equal(quiet(main, "show-ref", "--verify", "--quiet", "refs/heads/feat/removed-before-archive"), true, "missing-worktree archive does not delete local branches");
  assert.match(saidAboutStash(missingRecord, "none"), /fresh tree from the default branch/);
  const restoredMissing = await unarchive(missingRecord, { model: "opus", effort: "high" }, async (request) => ({
    ok: true,
    session: session(request.cwd, "restored-missing"),
    reused: false,
  }));
  assert.equal(restoredMissing.ok, true, restoredMissing.ok ? "" : restoredMissing.why);
  assert.equal(existsSync(missingReal), true, "restoring a fromTip archive rebuilds the worktree");
  assert.match(restoredMissing.ok ? restoredMissing.note : "", /fresh tree from the default branch/);
  at(main, "worktree", "remove", "--force", missingReal);
  at(main, "branch", "-D", "feat/removed-before-archive");
  at(main, "branch", "-D", "feat/removed-before-archive-2");
  console.log("ok   a missing worktree with a known repo archives from tip and restores cleanly");

  const self = tree("archives-itself");
  const selfRow = session(self, "sid-self");
  assert.equal(archiveCaller(selfRow, " \n").ok, false);
  assert.equal(readRequest(keyOf(self)), undefined);
  const selfArchived = archiveCaller(selfRow, "Archived in my own words.\n");
  assert.equal(selfArchived.ok, true, selfArchived.ok ? "" : selfArchived.why);
  assert.equal(readRequest(keyOf(self))?.mode, "archive");
  assert.equal(typeof readRequest(keyOf(self))?.notedAt, "number");
  const parkInstead = parkCaller(selfRow, "Park it instead.\n");
  assert.equal(parkInstead.ok, false);
  assert.match(parkInstead.ok ? "" : parkInstead.why, /passe archive --message/);
  const settledSelf = await settleArchiving({ sessions: [selfRow], close: () => ({ ok: true }) });
  assert.deepEqual(settledSelf.map((r) => r.ok), [true]);
  assert.equal(existsSync(self), false);
  assert.equal(readArchived(archivedKeyOf(self))?.note, "Archived in my own words.");
  console.log("ok   a session that runs passe archive itself is archived with its note");

  const three = tree("no-note");
  await archive(session(three, "sid-three"), send);
  assert.deepEqual(
    await settleArchiving({ sessions: [], close: () => ({ ok: true }), alive: () => true }),
    [],
    "a session that is still running is given time",
  );
  const silent = await settleArchiving({ sessions: [], close: () => ({ ok: true }), alive: () => false });
  assert.equal(silent.length, 1);
  assert.equal(silent[0]!.ok, false);
  assert.match(silent[0]!.ok ? "" : silent[0]!.why, /ended before it ran passe archive/);
  assert.equal(readRequest(keyOf(three)), undefined);
  assert.equal(existsSync(three), true, "it keeps its worktree — it never said what it was doing");
  at(main, "worktree", "remove", "--force", three);
  console.log("ok   a session that dies before writing its note is not archived and keeps its tree");

  const parkedAs = (cwd: string, sessionId: string) => ask({
    mode: "park", cwd, agent: "claude", worktree: cwd.split("/").pop()!, repo: "demo", sessionId, pid: 4_000,
  }, 1_000);

  const resting = tree("resting");
  parkedAs(resting, "sid-resting");
  assert.equal((await archiveParked(readRequest(keyOf(resting))!)).ok, false, "a request still waiting for its note is not parked yet");
  stamp(keyOf(resting), 2_000);
  noted(keyOf(resting), "Parked at the store.\n");
  const fromParked = await archiveParked(readRequest(keyOf(resting))!, () => 1_800_000_000_000);
  assert.equal(fromParked.ok, true);
  assert.match(fromParked.ok ? fromParked.note : "", /its worktree and its branch are gone/);
  assert.equal(existsSync(resting), false);
  assert.equal(readRequest(keyOf(resting)), undefined, "the parked row is gone");
  const restingRecord = readArchived(archivedKeyOf(resting))!;
  assert.equal(restingRecord.sessionId, "sid-resting");
  assert.equal(restingRecord.note, "Parked at the store.");
  assert.equal(restingRecord.archivedAt, 1_800_000_000_000);
  assert.ok(restingRecord.stash);
  assert.equal(quiet(main, "rev-parse", "--verify", restingRecord.stashRef!), true);
  assert.equal(fromParked.ok && fromParked.left, undefined);
  console.log("ok   a parked session is archived at once, with its parking note");

  const twinned = tree("twinned");
  const twin = join(home, "twin");
  at(main, "worktree", "add", "--force", twin, "feat/twinned");
  parkedAs(twinned, "sid-twinned");
  stamp(keyOf(twinned), 2_000);
  noted(keyOf(twinned), "Parked with its branch in use elsewhere.\n");
  const withLeftover = await archiveParked(readRequest(keyOf(twinned))!);
  assert.ok(withLeftover.ok, withLeftover.ok ? "" : withLeftover.why);
  assert.match(withLeftover.note, /its worktree is gone, but /);
  assert.deepEqual([withLeftover.left, withLeftover.quiet], [true, undefined], "a branch left behind is marked, not quiet");
  at(main, "worktree", "remove", "--force", twin);
  console.log("ok   an archive that leaves its branch behind says so");

  const withModule = tree("with-module", false);
  const nested = join(withModule, "vendor", "module");
  at(withModule, "-c", "protocol.file.allow=always", "submodule", "add", main, "vendor/module");
  writeFileSync(join(nested, "tracked.txt"), "local commit\n");
  at(nested, "commit", "-am", "unpublished module commit");
  writeFileSync(join(nested, "shared.txt"), "staged inside\n");
  at(nested, "add", "shared.txt");
  writeFileSync(join(nested, "shared.txt"), "unstaged inside\n");
  writeFileSync(join(nested, "loose.txt"), "loose inside\n");
  const parentIndex = at(withModule, "ls-files", "--stage");
  const moduleIndex = at(nested, "ls-files", "--stage");
  const moduleHead = at(nested, "rev-parse", "HEAD");
  const admin = at(withModule, "rev-parse", "--absolute-git-dir").trim().split("/").at(-1)!;
  assert.throws(() => retainCheckout({ cwd: withModule, main, key: "rollback", admin }, () => { throw new Error("record not written"); }), /record not written/);
  assert.equal(at(withModule, "ls-files", "--stage"), parentIndex);
  assert.equal(at(nested, "ls-files", "--stage"), moduleIndex);
  parkedAs(withModule, "sid-module");
  stamp(keyOf(withModule), 2_000);
  at(main, "worktree", "lock", withModule);
  const locked = await archiveParked(readRequest(keyOf(withModule))!);
  assert.ok(!locked.ok && locked.why.includes("locked"));
  assert.equal(at(withModule, "ls-files", "--stage"), parentIndex);
  assert.equal(readFileSync(join(nested, "shared.txt"), "utf8"), "unstaged inside\n");
  at(main, "worktree", "unlock", withModule);
  const archivedModule = await archiveParked(readRequest(keyOf(withModule))!);
  assert.ok(archivedModule.ok, archivedModule.ok ? "" : archivedModule.why);
  assert.equal(existsSync(withModule), false);
  const savedModule = readArchived(archivedKeyOf(withModule))!;
  assert.ok(savedModule.admin);
  await assert.rejects(discardArchive(savedModule, async () => {
    const racingRestore = await unarchive(savedModule, { model: "opus", effort: "high" }, async () => { throw new Error("must not launch"); });
    assert.ok(!racingRestore.ok && racingRestore.why.includes("already"));
    throw new Error("trash unavailable");
  }), /trash unavailable/);
  assert.equal(readArchived(savedModule.key)?.admin, admin);
  at(main, "worktree", "prune", "--expire=now");
  at(main, "worktree", "add", "--detach", withModule, "HEAD");
  const refusedModule = await unarchive(savedModule, { model: "opus", effort: "high" }, async () => { throw new Error("must not launch"); });
  assert.ok(!refusedModule.ok && refusedModule.why.includes("occupied"));
  at(main, "worktree", "remove", withModule);
  const restoredModule = await unarchive(savedModule, { model: "opus", effort: "high" }, async request => ({ ok: true, session: session(request.cwd, "fresh-module"), reused: false }));
  assert.ok(restoredModule.ok, restoredModule.ok ? "" : restoredModule.why);
  assert.equal(at(withModule, "ls-files", "--stage"), parentIndex);
  assert.equal(at(nested, "ls-files", "--stage"), moduleIndex);
  assert.equal(at(nested, "rev-parse", "HEAD"), moduleHead);
  assert.equal(readFileSync(join(nested, "shared.txt"), "utf8"), "unstaged inside\n");
  assert.equal(readFileSync(join(nested, "loose.txt"), "utf8"), "loose inside\n");
  console.log("ok   a staged submodule keeps its checkout, local commit, index and loose files through archive and restore");

  const snoozed = tree("snoozed", false);
  parkedAs(snoozed, "sid-snoozed");
  stamp(keyOf(snoozed), 2_000);
  scheduleOn(keyOf(snoozed), { command: "false" });
  const [once, twice] = await Promise.all([archiveParked(readRequest(keyOf(snoozed))!), archiveParked(readRequest(keyOf(snoozed))!)]);
  assert.equal(once!.ok && twice!.ok, true);
  assert.match(twice!.ok ? twice!.note : "", /already being archived/);
  assert.equal(existsSync(snoozed), false);
  assert.equal(readArchived(archivedKeyOf(snoozed))?.note, undefined, "no note is archived as none");
  assert.equal(readRequest(keyOf(snoozed)), undefined);
  console.log("ok   a scheduled session with no note is archived once, however often it is asked");

  const vanished = tree("vanished");
  parkedAs(vanished, "sid-vanished");
  stamp(keyOf(vanished), 2_000);
  rmSync(vanished, { recursive: true, force: true });
  const notTaken = await archiveParked(readRequest(keyOf(vanished))!);
  assert.equal(notTaken.ok, false);
  assert.equal(readRequest(keyOf(vanished))?.parkedAt, 2_000, "a failed archive leaves the parked row as it was");
  assert.equal(readArchived(archivedKeyOf(vanished)), undefined);
  at(main, "worktree", "prune");
  console.log("ok   a parked archive that fails keeps the parked row");

  assert.match(saidAboutStash(record, "none"), /no uncommitted work/);
  assert.match(saidAboutStash(record, "clean"), /tracked and untracked, is back/);
  assert.match(saidAboutStash(record, "conflicted"), /resolve the conflicts/);
  assert.match(saidAboutStash(record, "conflicted"), new RegExp(record.stashRef!));
  assert.match(saidAboutStash(record, "failed"), /Not all of its uncommitted work came back/);
  assert.match(saidAboutStash(record, "failed"), new RegExp(record.stashRef!));
  console.log("ok   what is said about the stash names the ref whenever the work is still only in it");

  const book = join(home, "task", "tasks", "a-book", "log");
  mkdirSync(book, { recursive: true });
  const withBook: Archived = { ...record, log: book };
  const plain = wakeMessage(withBook, "It came back clean.");
  assert.doesNotMatch(plain, /transcript list/);
  assert.match(plain, /passe handoff\./);
  assert.match(plain, new RegExp(book));
  assert.match(plain, /archived and has just been restored\. It came back clean\./);
  assert.match(plain, /is the instruction the session left/);

  const transcript = join(home, "transcript.jsonl");
  writeFileSync(transcript, JSON.stringify({ type: "user", message: { role: "user", content: "start here" } }) + "\n");
  const chained = wakeMessage({ ...withBook, transcript }, "It came back clean.");
  assert.match(chained, /Prior sessions transcript list \(oldest→newest\)/);
  console.log("ok   the wake message carries the log, the transcript chain and the handoff note");

  let launched: OpenRequest[] = [];
  const launch = async (request: OpenRequest): Promise<Opened> => {
    launched.push(request);
    return { ok: true, session: session(request.cwd, "fresh"), reused: false };
  };

  const occupied = await unarchive({ ...record, cwd: main }, { model: "opus", effort: "high" }, launch);
  assert.equal(occupied.ok, false);
  assert.match(occupied.ok ? "" : occupied.why, /occupied again/);
  assert.equal(launched.length, 0);
  assert.equal(readArchived(key)?.key, key, "a refused rebuild keeps the record");

  const failed = await unarchive(withBook, { model: "opus", effort: "high" }, async () => ({ ok: false, why: "no pane was free" }));
  assert.equal(failed.ok, false);
  assert.equal(readArchived(key)?.key, key, "a restore that could not start keeps the record");
  assert.equal(readArchived(key)?.rebuilt, "clean", "and remembers the tree it already rebuilt");
  assert.equal(quiet(main, "rev-parse", "--verify", record.stashRef!), true, "and keeps the stash pinned");
  writeFileSync(join(one, "between.txt"), "written after the failed launch\n");
  console.log("ok   a rebuild onto an occupied path and a launch that fails both leave the record standing");

  const woken = await unarchive({ ...readArchived(key)!, log: book }, { model: "astra", effort: "xhigh" }, launch);
  assert.equal(woken.ok, true, woken.ok ? "" : woken.why);
  assert.match(woken.ok ? woken.note : "", /is back, and its uncommitted work/);
  assert.equal(launched.length, 1);
  assert.equal(launched[0]!.cwd, one);
  assert.equal(launched[0]!.agent, "pi");
  assert.deepEqual(launched[0]!.flags, ["--model", "openai-codex/gpt-6.2-astra", "--thinking", "xhigh"]);
  assert.equal(launched[0]!.log, book);
  assert.deepEqual(launched[0]!.previous, { agent: "claude", sessionId: "sid-one" });
  assert.match(launched[0]!.message!, /archived and has just been restored/);

  assert.equal(existsSync(one), true, "the worktree is back");
  assert.equal(readFileSync(join(one, "tracked.txt"), "utf8"), "changed in work\n");
  assert.equal(readFileSync(join(one, "loose.txt"), "utf8"), "untracked in work\n");
  assert.equal(at(one, "rev-parse", "--abbrev-ref", "HEAD").trim(), "feat/work", "the branch is cut again at the archived commit");
  assert.equal(readFileSync(join(one, "between.txt"), "utf8"), "written after the failed launch\n", "the retry resumed in the tree it had rebuilt");
  assert.equal(readArchived(key), undefined, "a clean restore forgets the record");
  assert.ok(launched[0]!.message!.includes(archivedNotePath(key)), "the new agent is told to start at the handoff note");
  assert.equal(readFileSync(archivedNotePath(key), "utf8"), "Stopped at the store.\nThe card is next.\n", "but keeps the handoff note the new agent is told to read");
  assert.equal(quiet(main, "rev-parse", "--verify", record.headRef), false);
  assert.equal(quiet(main, "rev-parse", "--verify", record.stashRef!), false, "and lets both refs go");
  console.log("ok   restoring puts the tree back, cuts the branch again, applies the work, then drops the record");

  const four = tree("fought", false);
  writeFileSync(join(four, "shared.txt"), "mine\n");
  writeFileSync(join(four, "CLAUDE.md"), "the house rules\n");
  await archive(session(four, "sid-four"), send);
  noted(keyOf(four), "Mid-flight.\n");
  const fourKey = archivedKeyOf(four);
  const fourthSettled = await settleArchiving({ sessions: [], close: () => ({ ok: true }), alive: () => false });
  assert.equal(fourthSettled.length, 1);
  assert.equal(fourthSettled[0]!.ok, true);
  assert.equal(quiet(main, "show-ref", "--verify", "--quiet", "refs/heads/feat/fought"), false);
  const fought = readArchived(fourKey)!;

  at(main, "commit", "--allow-empty", "-m", "the main checkout moved on");
  at(main, "branch", "feat/fought", "main");
  launched = [];
  const taken = await unarchive(fought, { model: "opus", effort: "high" }, launch);
  assert.equal(taken.ok, false);
  assert.match(taken.ok ? "" : taken.why, /`feat\/fought` exists again/);
  assert.equal(existsSync(four), false, "nothing was put back");
  assert.equal(launched.length, 0);
  assert.equal(readArchived(fourKey)?.key, fourKey, "a name that is taken again keeps the record");
  assert.equal(quiet(main, "rev-parse", "--verify", fought.headRef), true, "and keeps both refs pinned");
  assert.equal(quiet(main, "rev-parse", "--verify", fought.stashRef!), true);
  at(main, "branch", "-D", "feat/fought");
  console.log("ok   a branch name taken again at another commit refuses the restore and starts nothing");

  const checkoutHook = join(main, ".git", "hooks", "post-checkout");
  writeFileSync(checkoutHook, '#!/bin/sh\nprintf "the house rules\\n" > CLAUDE.md\n', { mode: 0o755 });
  const unapplied = await unarchive(fought, { model: "opus", effort: "high" }, launch);
  rmSync(checkoutHook);
  assert.equal(unapplied.ok, true, "the agent is started even though the saved work would not go on");
  assert.match(unapplied.ok ? unapplied.note : "", /is back, but not all of its uncommitted work came back/);
  assert.equal(launched.length, 1);
  assert.match(launched[0]!.message!, new RegExp(fought.stashRef!));
  assert.equal(readFileSync(join(four, "shared.txt"), "utf8"), "mine\n", "the tracked changes did go on");
  assert.equal(readFileSync(join(four, "CLAUDE.md"), "utf8"), "the house rules\n", "the file that was in the way is untouched");
  assert.equal(readArchived(fourKey)?.key, fourKey, "an apply that did not go on keeps the record");
  assert.equal(quiet(main, "rev-parse", "--verify", fought.stashRef!), true, "and keeps the stash pinned");
  assert.equal(quiet(main, "rev-parse", "--verify", fought.headRef), false, "the commit is in the tree now, so its ref goes");
  console.log("ok   an untracked file the rebuilt tree already has stops the apply, and the restore still starts the agent");

  const lostTree = tree("lost-ask", false);
  const lostRow = session(lostTree, "sid-lost", { statusUpdatedAt: 1_000 });
  const lostAsk = await archive(lostRow, async () => ({ ok: false, uncertain: true, why: "The host did not confirm the write." }));
  assert.ok(!lostAsk.ok && lostAsk.uncertain);
  const askedAt = readRequest(keyOf(lostTree))!.askedAt;
  sent = [];
  assert.deepEqual(await chaseEnds({ sessions: [lostRow], send, now: () => askedAt + endChaseMs - 1 }), [], "nothing is sent before the session has been quiet for a while");
  assert.deepEqual(await chaseEnds({ sessions: [{ ...lostRow, backgroundJob: true }], send, now: () => askedAt + endChaseMs }), [], "a background job is not quiet");
  const [, chasedWhileSettling] = await Promise.all([
    settleArchiving({ sessions: [lostRow], close: () => ({ ok: true }) }),
    chaseEnds({ sessions: [lostRow], send, now: () => askedAt + endChaseMs }),
  ]);
  assert.deepEqual(chasedWhileSettling, [{ worktree: "lost-ask", resent: true }], "a settle pass with nothing to take away does not hold the chase off");
  assert.deepEqual(sent, [["passe:@1.%1", archiveMessage(), "claude"]], "a request that never arrived is sent once more");
  const resentAt = readRequest(keyOf(lostTree))!.resentAt!;
  assert.equal(resentAt, askedAt + endChaseMs);
  assert.deepEqual(await chaseEnds({ sessions: [lostRow], send, now: () => resentAt + endChaseMs - 1 }), [], "the second ask gets its own quiet minute");
  assert.deepEqual(await chaseEnds({ sessions: [lostRow], send, now: () => resentAt + endChaseMs }), [{ worktree: "lost-ask", stalled: "missing" }]);
  assert.equal(sent.length, 1, "it is not sent a third time");
  assert.equal(readRequest(keyOf(lostTree))?.stalled, "missing");
  assert.deepEqual(await chaseEnds({ sessions: [lostRow], send, now: () => resentAt + 10 * endChaseMs }), [], "a stalled request waits for the user");
  const again = await askToEndAgain(lostRow, send, resentAt + 20 * endChaseMs);
  assert.equal(again.ok, true);
  assert.equal(sent.length, 2);
  assert.equal(readRequest(keyOf(lostTree))?.stalled, undefined, "asking again clears the stall");
  assert.equal(readRequest(keyOf(lostTree))?.resentAt, resentAt + 20 * endChaseMs);
  assert.equal(archiveCaller(lostRow, "Picked up after the lost ask.").ok, true);
  assert.deepEqual(await chaseEnds({ sessions: [lostRow], send, now: () => resentAt + 30 * endChaseMs }), [], "a noted request is never chased");
  assert.equal((await settleArchiving({ sessions: [lostRow], close: () => ({ ok: true }) }))[0]?.ok, true);
  await discardArchive(readArchived(archivedKeyOf(lostTree))!);
  console.log("ok   an archive ask that never arrived is sent once more, then the row waits for the user to ask again");

  const edited = tree("late-edit");
  const editor = session(edited, "sid-editor");
  assert.ok((await archive(editor, send)).ok);
  noted(keyOf(edited), "edited");
  const [changed] = await settleArchiving({ sessions: [editor], close: () => {
    writeFileSync(join(edited, "loose.txt"), "saved during shutdown");
    return { ok: true };
  } });
  assert.equal(changed.ok, false);
  assert.equal(readFileSync(join(edited, "loose.txt"), "utf8"), "saved during shutdown");
  assert.equal(readArchived(archivedKeyOf(edited)), undefined);

  const unpinned = tree("lost-pin");
  const lostPin = session(unpinned, "sid-pin");
  assert.ok((await archive(lostPin, send)).ok);
  noted(keyOf(unpinned), "a ref changed");
  const [unverified] = await settleArchiving({ sessions: [lostPin], close: () => {
    at(main, "update-ref", "-d", refFor(archivedKeyOf(unpinned), "stash"));
    return { ok: true };
  } });
  assert.equal(unverified.ok, false);
  assert.ok(existsSync(join(unpinned, "loose.txt")));

  const interrupted = tree("interrupted");
  const owner = session(interrupted, "sid-interrupted");
  const recoveryKey = archivedKeyOf(interrupted);
  assert.ok((await archive(owner, send, false, undefined, { session: owner, task: "interrupted" })).ok);
  noted(keyOf(interrupted), "saved before removal");
  mkdirSync(archivedNotePath(recoveryKey));
  await assert.rejects(settleArchiving({ sessions: [owner], close: () => ({ ok: true }) }));
  assert.equal(existsSync(interrupted), false);
  const { freeKey } = await import("./archived.ts");
  assert.notEqual(freeKey(recoveryKey), recoveryKey);
  rmdirSync(archivedNotePath(recoveryKey));
  const { forget: forgetInterrupted } = await import("./parked.ts");
  forgetInterrupted(keyOf(interrupted));
  assert.equal((await settleArchiving({ sessions: [] }))[0]?.ok, true);
  assert.equal(readArchived(recoveryKey)?.note, "saved before removal");
  assert.equal(at(main, "show", refFor(recoveryKey, "stash") + "^3:loose.txt").trim(), "untracked in interrupted");
  assert.equal(readRequest(keyOf(interrupted)), undefined);

  const { deliverCompletion, pendingCompletions } = await import("./completion.ts");
  const [delivery] = pendingCompletions();
  assert.ok(delivery);
  let recorded = 0, called = 0, retried = 0;
  const history = { list: () => [], record: () => { recorded++; } };
  const hooks = [
    { name: "once", activity: { onTaskDone() { called++; } } },
    { name: "retry", activity: { retryTaskDone: true, onTaskDone() { if (!retried++) throw new Error("retry"); } } },
  ];
  await assert.rejects(deliverCompletion(delivery, history, hooks, {} as never), /retry/);
  await deliverCompletion(delivery, history, hooks, {} as never);
  assert.deepEqual([recorded, called, retried], [1, 1, 2]);
  assert.ok(!pendingCompletions().includes(delivery));

  const heardTree = tree("heard-ask", false);
  const heardTranscript = join(home, "heard.jsonl");
  writeFileSync(heardTranscript, "{}\n");
  const heardRow = session(heardTree, "sid-heard", { statusUpdatedAt: 1_000 });
  ask({ mode: "archive", cwd: heardTree, agent: "claude", worktree: "heard-ask", sessionId: "sid-heard", pid: 4_000, transcript: heardTranscript, transcriptFrom: 3 }, 5_000);
  writeFileSync(heardTranscript, `{}\n${JSON.stringify({ message: { content: archiveMessage() } })}\n`);
  sent = [];
  assert.deepEqual(await chaseEnds({ sessions: [heardRow], send, now: () => 5_000 + endChaseMs }), [{ worktree: "heard-ask", stalled: "ignored" }]);
  assert.deepEqual(sent, [], "a session that got the ask is not sent it again");
  assert.equal(readRequest(keyOf(heardTree))?.stalled, "ignored");
  console.log("ok   a session that received the ask and stopped anyway is marked, not asked again");

  assert.equal(at(main, "stash", "list").trim(), "", "the shared stash stack is still untouched at the end");
  console.log("\nall ok");
} finally {
  rmSync(home, { recursive: true, force: true });
}
