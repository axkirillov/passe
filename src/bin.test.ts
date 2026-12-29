import "./fixture-catalog.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-bin-")));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { installSessionPlugins } = await import("./fixture-session-plugins.ts");
installSessionPlugins();
process.env.GIT_AUTHOR_NAME = "passe Test";
process.env.GIT_AUTHOR_EMAIL = "test@passe.invalid";
process.env.GIT_COMMITTER_NAME = "passe Test";
process.env.GIT_COMMITTER_EMAIL = "test@passe.invalid";

const { archiveCaller, archiveMessage, close, emptyBin, settleArchiving, unarchive, wakeMessage } = await import("./archive.ts");
const { all: allArchived, binDays, binned, daysLeft, expired, keep, read: readArchived } = await import("./archived.ts");
const { keyOf, read: readRequest, waiting } = await import("./parked.ts");
const { binary } = await import("./git.ts");
const { slug, taskOf } = await import("./about.ts");
const { claim, start } = await import("./log.ts");
const { memberships } = await import("./task-history.ts");

import type { Session } from "./line.ts";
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
const day = 24 * 60 * 60 * 1000;

function tree(name: string): string {
  const path = join(trees, name);
  at(main, "worktree", "add", "-b", `feat/${name}`, path);
  writeFileSync(join(path, "tracked.txt"), `changed in ${name}\n`);
  writeFileSync(join(path, "loose.txt"), `untracked in ${name}\n`);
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

let sent: [string, string][] = [];
const send = async (s: Session, text: string) => {
  sent.push([s.sessionId, text]);
  return { ok: true as const };
};

const keyFor = (cwd: string) => slug(taskOf(cwd));

try {
  mkdirSync(main, { recursive: true });
  at(main, "init", "-b", "main");
  at(main, "config", "commit.gpgsign", "false");
  writeFileSync(join(main, "tracked.txt"), "one\n");
  at(main, "add", "-A");
  at(main, "commit", "-m", "first");

  const ended: string[] = [];
  const end = (s: Session) => { ended.push(s.sessionId); return { ok: true }; };

  const onMain = await close(session(realpathSync(main), "sid-main"), send, { end });
  assert.deepEqual(onMain, { ok: true, note: "Closed demo.", quiet: true });
  assert.deepEqual(ended, ["sid-main"]);
  assert.deepEqual(sent, [], "the main checkout is not asked for a note");
  assert.equal(allArchived().length, 0, "the main checkout goes nowhere near the bin");
  console.log("ok   closing the main checkout only ends its session");

  const refusedOnMain = await close(session(realpathSync(main), "sid-main"), send, { end: () => ({ ok: false, why: "the pane is gone" }) });
  assert.deepEqual(refusedOnMain, { ok: false, why: "the pane is gone" });
  console.log("ok   a main checkout that will not close says why");

  const goneTree = tree("gone-on-close");
  const goneTaskId = "20261130-110000-gone-on-close";
  start(goneTaskId, "Close after worktree removal.");
  claim(goneTree, goneTaskId);
  rmSync(goneTree, { recursive: true, force: true });
  at(main, "worktree", "prune");
  ended.length = 0;
  const closedGone = await close(session(goneTree, "sid-gone"), send, { end, now: () => 1_700_000_005_000 });
  assert.deepEqual(closedGone, { ok: true, note: "Closed gone-on-close.", quiet: true });
  assert.deepEqual(ended, ["sid-gone"]);
  assert.equal(memberships(goneTaskId).sessions.find((s) => s.sessionId === "sid-gone")?.endedAt, 1_700_000_005_000);
  console.log("ok   closing a session whose worktree is gone ends the session and records task history");

  const one = tree("work");
  ended.length = 0;
  const noPane = await close(session(one, "sid-one", { address: undefined }), send, { end });
  assert.equal(noPane.ok, false);
  assert.match(noPane.ok ? "" : noPane.why, /has no pane — nothing was closed/);
  const held = await close(session(one, "sid-one", { request: { onScreen: false } as Session["request"] }), send, { end });
  assert.equal(held.ok, false);
  assert.match(held.ok ? "" : held.why, /unanswered request; closing is held/);
  assert.deepEqual(sent, []);
  assert.deepEqual(waiting(), []);
  assert.deepEqual(ended, []);
  console.log("ok   closing a worktree without a pane or with an unanswered request is refused, like archiving");

  const asked = await close(session(one, "sid-one"), send, { end });
  assert.deepEqual(asked, { ok: true, awaitsNote: true, note: `work is writing its handoff, then it goes to the bin for ${binDays} days.`, quiet: true });
  assert.deepEqual(ended, [], "the session is not ended yet");
  assert.equal(existsSync(one), true, "nor is its worktree taken");
  assert.deepEqual(sent, [["sid-one", archiveMessage(true)]]);
  assert.match(sent[0]![1], /being put in the bin/);
  assert.match(sent[0]![1], new RegExp(`bin for ${binDays} days`));
  assert.match(sent[0]![1], /Bring your log up to date\./);
  const request = readRequest(keyOf(one))!;
  assert.equal(request.mode, "archive");
  assert.equal(request.binned, true);
  console.log("ok   closing a worktree asks the session for its log and a handoff, as archiving does");

  const live = session(one, "sid-one");
  assert.deepEqual(await settleArchiving({ sessions: [live], close: end }), [], "nothing settles before passe archive runs");
  const called = archiveCaller(live, "Stopped at the store.\nThe card is next.\n");
  assert.deepEqual(called, { ok: true, note: "work is being put in the bin. Passe closes this session and takes the worktree away now; stop here." });
  assert.equal(readRequest(keyOf(one))!.binned, true, "passe archive keeps the request binned");
  const closedAt = 1_700_000_000_000;
  const settledNow = await settleArchiving({ sessions: [live], close: end, now: () => closedAt });
  assert.deepEqual(settledNow, [{ ok: true, note: `Closed work — in the bin for ${binDays} days.`, quiet: true }]);
  assert.deepEqual(ended, ["sid-one"]);
  assert.equal(existsSync(one), false, "the worktree is gone");
  assert.equal(quiet(main, "show-ref", "--verify", "--quiet", "refs/heads/feat/work"), false, "and the branch with it");
  assert.equal(readRequest(keyOf(one)), undefined, "the request is dropped");

  const record = readArchived(keyFor(one))!;
  assert.ok(record, "a record is kept");
  assert.equal(record.binned, true);
  assert.equal(record.archivedAt, closedAt);
  assert.equal(record.branch, "feat/work");
  assert.equal(record.sessionId, "sid-one");
  assert.equal(record.note, "Stopped at the store. The card is next.");
  assert.ok(record.stash, "the uncommitted files went into a stash");
  assert.equal(quiet(main, "rev-parse", "--verify", record.headRef), true);
  assert.equal(quiet(main, "rev-parse", "--verify", record.stashRef!), true);
  assert.equal(at(main, "stash", "list").trim(), "", "the shared stash stack was never touched");
  assert.deepEqual(binned().map((r) => r.key), [record.key]);
  console.log("ok   once the session runs passe archive, it ends and the branch, the commit, the files and the note go in the bin");

  assert.equal(daysLeft(record, closedAt), binDays);
  assert.equal(daysLeft(record, closedAt + 1), binDays);
  assert.equal(daysLeft(record, closedAt + day), binDays - 1);
  assert.equal(daysLeft(record, closedAt + binDays * day - 1), 1);
  assert.equal(daysLeft(record, closedAt + binDays * day), 0);
  assert.equal(daysLeft(record, closedAt + 30 * day), 0);
  console.log("ok   the days left count down from seven and stop at zero");

  const book = join(home, "task", "tasks", "a-book", "log");
  mkdirSync(book, { recursive: true });
  const wake = wakeMessage({ ...record, log: book }, "It came back clean.");
  assert.match(wake, /^passe handoff\./);
  assert.match(wake, new RegExp(book));
  assert.match(wake, /closed into the bin and has just been restored\. It came back clean\. /);
  assert.match(wake, /is the instruction the session left for whoever picks it up — start there\.$/);
  const noteless = wakeMessage({ ...record, log: book, note: undefined }, "It came back clean.");
  assert.match(noteless, /closed into the bin and has just been restored\. It came back clean\.$/, "a record binned before close asked for notes points at none");
  console.log("ok   a binned session wakes to the standard handoff and its note");

  const launched: OpenRequest[] = [];
  const launch = async (request: OpenRequest): Promise<Opened> => {
    launched.push(request);
    return { ok: true, session: session(request.cwd, "fresh"), reused: false };
  };
  const back = await unarchive({ ...record, log: book }, { model: "opus", effort: "high" }, launch);
  assert.equal(back.ok, true, back.ok ? "" : back.why);
  assert.equal(launched.length, 1);
  assert.match(launched[0]!.message!, /closed into the bin and has just been restored/);
  assert.equal(readFileSync(join(one, "tracked.txt"), "utf8"), "changed in work\n");
  assert.equal(readFileSync(join(one, "loose.txt"), "utf8"), "untracked in work\n");
  assert.equal(at(one, "rev-parse", "--abbrev-ref", "HEAD").trim(), "feat/work");
  assert.equal(readArchived(record.key), undefined, "the bin lets go of it");
  assert.equal(quiet(main, "rev-parse", "--verify", record.headRef), false);
  assert.equal(quiet(main, "rev-parse", "--verify", record.stashRef!), false);
  console.log("ok   restoring from the bin puts the tree, the branch and the files back");

  const old = tree("old");
  const fresh = tree("fresh");
  for (const [cwd, sid, at] of [[old, "sid-old", closedAt], [fresh, "sid-fresh", closedAt + 3 * day]] as const) {
    await close(session(cwd, sid), send, { end });
    archiveCaller(session(cwd, sid), "A note.\n");
    await settleArchiving({ sessions: [session(cwd, sid)], close: end, now: () => at });
  }
  const oldRecord = readArchived(keyFor(old))!;
  const freshRecord = readArchived(keyFor(fresh))!;

  assert.deepEqual(expired(closedAt + binDays * day - 1), [], "nothing is let go before its seven days");
  assert.deepEqual(await emptyBin(closedAt + binDays * day - 1), { gone: [], failed: [] });
  assert.deepEqual(await emptyBin(closedAt + binDays * day), { gone: ["old"], failed: [] });
  assert.equal(readArchived(oldRecord.key), undefined, "the old one is gone");
  assert.equal(quiet(main, "rev-parse", "--verify", oldRecord.headRef), false, "with its refs");
  assert.equal(quiet(main, "rev-parse", "--verify", oldRecord.stashRef!), false);
  assert.equal(readArchived(freshRecord.key)?.key, freshRecord.key, "the newer one stays");
  assert.equal(quiet(main, "rev-parse", "--verify", freshRecord.headRef), true);
  assert.deepEqual(await emptyBin(closedAt + binDays * day), { gone: [], failed: [] }, "emptying twice lets go of nothing more");
  console.log("ok   the bin lets go of sessions after seven days, oldest first, refs and all");

  const { binned: _, note: __, ...archivedRecord } = { ...freshRecord, key: "long-archived", archivedAt: closedAt - 100 * day };
  keep(archivedRecord, "An archived note.");
  assert.deepEqual(await emptyBin(closedAt + 100 * day), { gone: ["fresh"], failed: [] });
  assert.equal(readArchived("long-archived")?.key, "long-archived", "an archived record is never emptied, however old");
  console.log("ok   an archived record is never let go by the bin");

  console.log("\nall ok");
} finally {
  rmSync(home, { recursive: true, force: true });
}
