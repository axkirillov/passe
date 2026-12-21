import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "passe-teardown-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { installRequests } = await import("./fixture-requests.ts");
installRequests(process.env.RELAY_QUEUE_DIR);
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi", "tmux");
const sessions = join(home, "sessions");
const projects = join(home, "projects");
mkdirSync(sessions, { recursive: true });
mkdirSync(projects, { recursive: true });
mkdirSync(process.env.RELAY_QUEUE_DIR, { recursive: true });
const ghSays = join(home, "gh-says.json");
writeFileSync(ghSays, "[]");
process.env.PASSE_GH = join(home, "gh");
writeFileSync(process.env.PASSE_GH, `#!/bin/sh\ncat "${ghSays}"\n`, { mode: 0o755 });

const { closeRequests, closeSession, readTree, removeTree, tearDown } = await import("./teardown.ts");
const { writeAsk } = await import("./ask.ts");
const { taskOf } = await import("./about.ts");
const { torn } = await import("./torn.ts");
const { ask, read: readParked, keyOf, settled } = await import("./parked.ts");
import type { Session } from "./line.ts";

const children: number[] = [];

let fails = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${name}`);
  fails++;
  console.log(`FAIL ${name}\n     got  ${g}\n     want ${w}`);
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "passe",
      GIT_AUTHOR_EMAIL: "passe@example.invalid",
      GIT_COMMITTER_NAME: "passe",
      GIT_COMMITTER_EMAIL: "passe@example.invalid",
    },
  });
}

function session(cwd: string, pid: number, address?: string): Session {
  const s: Session = {
    agent: "claude",
    address,
    pid,
    sessionId: `0000-${pid}`,
    cwd,
    name: `w-${pid}`,
    steps: [],
    first: false,
    tooFull: false,
    worktree: cwd.split("/").pop()!,
    status: "idle",
    bucket: "idle",
    detail: "turn ended, nothing running",
  };
  writeFileSync(join(sessions, `${pid}.json`), JSON.stringify({ pid, sessionId: s.sessionId, cwd, kind: "interactive" }));
  return s;
}

function key(cwd: string): string {
  return join(projects, cwd.replace(/[^A-Za-z0-9-]/g, "-"));
}

function sleeper(): number {
  const child = spawn("/bin/sleep", ["60"], { stdio: "ignore" });
  if (child.pid === undefined) throw new Error("no pid");
  children.push(child.pid);
  return child.pid;
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function gone(pid: number): Promise<boolean> {
  for (let waited = 0; waited < 3_000; waited += 25) {
    if (!alive(pid)) return true;
    await new Promise((r) => setTimeout(r, 25));
  }
  return !alive(pid);
}

try {
  const main = join(home, "repo");
  mkdirSync(main);
  git(main, "init", "-b", "main", ".");
  writeFileSync(join(main, "README.md"), "# fixture\n");
  git(main, "add", "README.md");
  git(main, "commit", "-m", "first");

  const tree = (name: string) => {
    const path = join(home, "worktrees", name);
    git(main, "worktree", "add", "-b", name, path);
    return path;
  };


  const concurrent = tree("concurrent");
  const alias = join(home, "alias");
  symlinkSync(concurrent, alias);
  const removing = removeTree(concurrent, undefined, false);
  const duplicate = await removeTree(alias, undefined, false);
  check("a second removal through an alias is refused while the first awaits Git", duplicate,
    { ok: false, why: "Cleanup is already running for this worktree." });
  check("the original cleanup finishes", await removing, { ok: true });

  const retry = tree("retry");
  writeFileSync(join(retry, "scratch"), "keep");
  check("a failed removal releases its lock", (await removeTree(retry, undefined, false)).ok, false);
  check("the worktree can then be removed after confirmation", await removeTree(retry, undefined, true), { ok: true });

  const throwing = tree("throwing");
  let threw = false;
  try {
    await removeTree(throwing, undefined, false, false, false, () => { throw Error("fixture"); });
  } catch {
    threw = true;
  }
  check("an unexpected failure escapes", threw, true);
  check("an unexpected failure also releases the lock", await removeTree(throwing, undefined, false), { ok: true });

  const clean = tree("clean");
  const readClean = await readTree(session(clean, sleeper()));
  check("a clean worktree holds nothing", [readClean.dirty, readClean.branch], [0, "clean"]);
  check("and it has never been pushed", readClean.unpushed, undefined);
  check("nothing refuses it", readClean.refuse, undefined);

  const dirty = tree("dirty");
  writeFileSync(join(dirty, "scratch.txt"), "half a thought\n");
  const readDirty = await readTree(session(dirty, sleeper()));
  check("an untracked file counts", readDirty.dirty, 1);

  const readMain = await readTree(session(main, sleeper()));
  check(
    "the main checkout is refused outright",
    readMain.refuse,
    "this is the main checkout, not a worktree — there is nothing to remove.",
  );


  const dirtyPid = sleeper();
  const refused = await tearDown(session(dirty, dirtyPid));
  check("a dirty tree is not torn down", "ok" in refused && refused.ok, false);
  check("and git says why", !refused.ok && refused.why.includes("contains modified or untracked files"), true);
  check("the worktree is still there", existsSync(dirty), true);
  check("and so is the session", alive(dirtyPid), true);
  check("and its record", existsSync(join(sessions, `${dirtyPid}.json`)), true);


  const cleanPid = sleeper();
  symlinkSync(clean, key(clean));
  const cleanTask = taskOf(clean);
  check("nothing says when this task ended yet", torn(cleanTask), null);
  const started = Date.now();
  const torned = await tearDown(session(clean, cleanPid));
  check("a clean worktree goes", torned, { ok: true });
  check("the directory is gone", existsSync(clean), false);
  const ended = torn(cleanTask);
  check("and the teardown stamped when it ended", ended !== null && ended.at >= started && ended.at <= Date.now(), true);
  check("outside the tree, so the mark outlives it", ended?.worktree, cleanTask);
  check("the branch with it", git(main, "branch", "--list", "clean").trim(), "");
  check("the session was ended", await gone(cleanPid), true);
  check("and its record deleted", existsSync(join(sessions, `${cleanPid}.json`)), false);
  check("and the project link with it", existsSync(key(clean)), false);


  const relayed = tree("relayed");
  const bystander = tree("bystander");
  const relay = (task: string) => {
    const pid = sleeper();
    writeFileSync(join(process.env.RELAY_QUEUE_DIR!, `${Date.now()}-${pid}.json`), JSON.stringify({ task }));
    return pid;
  };
  const ownRelay = relay(relayed);
  const otherRelay = relay(bystander);
  check("a worktree with a relay window goes", await tearDown(session(relayed, sleeper())), { ok: true });
  check("its request window is closed", await gone(ownRelay), true);
  check("another worktree's relay window stays", alive(otherRelay), true);

  const fallbackTask = join(home, "fallback-dir");
  const missingTree = join(home, "worktrees", "already-gone");
  const askOwner = session(missingTree, sleeper());
  const askFile = writeAsk("done", askOwner, "Finished.\n");
  const askRelayPid = sleeper();
  const recordRelayPid = sleeper();
  const roundRelayPid = sleeper();
  const bystanderRelayPid = sleeper();
  writeFileSync(join(process.env.RELAY_QUEUE_DIR!, `${Date.now()}-${askRelayPid}.json`), JSON.stringify({ task: fallbackTask, source: askFile }));
  writeFileSync(join(process.env.RELAY_QUEUE_DIR!, `${Date.now() + 1}-${recordRelayPid}.json`), JSON.stringify({ task: fallbackTask, session: "rec-own" }));
  writeFileSync(join(process.env.RELAY_QUEUE_DIR!, `${Date.now() + 2}-${roundRelayPid}.json`), JSON.stringify({ task: fallbackTask, id: "round-own" }));
  writeFileSync(join(process.env.RELAY_QUEUE_DIR!, `${Date.now() + 3}-${bystanderRelayPid}.json`), JSON.stringify({ task: fallbackTask, id: "round-other" }));
  check(
    "closeRequests closes relays launched from a fallback directory via ask source, record id, or relay round",
    closeRequests(missingTree, missingTree, { sessionId: askOwner.sessionId, recordId: "rec-own", request: { round: "round-own", onScreen: false } }),
    true,
  );
  check("ask-sourced relay closed", await gone(askRelayPid), true);
  check("record-tagged relay closed", await gone(recordRelayPid), true);
  check("round-matched relay closed", await gone(roundRelayPid), true);
  check("unrelated fallback relay stays open", alive(bystanderRelayPid), true);

  const doneOwner = session(join(home, "worktrees", "ending"), sleeper());
  const doneFile = writeAsk("done", doneOwner, "Finished.\n");
  const doneRelayPid = sleeper();
  const extraRelayPid = sleeper();
  writeFileSync(join(process.env.RELAY_QUEUE_DIR!, `${Date.now() + 4}-${doneRelayPid}.json`), JSON.stringify({ task: doneOwner.cwd, source: doneFile }));
  writeFileSync(join(process.env.RELAY_QUEUE_DIR!, `${Date.now() + 5}-${extraRelayPid}.json`), JSON.stringify({ task: doneOwner.cwd, source: join(home, "note.md") }));
  check("closeRequests can keep the Done card it was asked to keep", closeRequests(doneOwner.cwd, doneOwner.cwd, doneOwner, doneFile), true);
  check("the session's other relay is closed", await gone(extraRelayPid), true);
  check("the kept Done card stays open", alive(doneRelayPid), true);


  const unmerged = tree("unmerged");
  writeFileSync(join(unmerged, "work.txt"), "the whole point of the branch\n");
  git(unmerged, "add", "work.txt");
  git(unmerged, "commit", "-m", "work");

  const ahead = await readTree(session(unmerged, sleeper()));
  check("a committed change is not dirty", ahead.dirty, 0);

  mkdirSync(key(unmerged));
  writeFileSync(join(key(unmerged), "a-session.jsonl"), "{}\n");

  const kept = await tearDown(session(unmerged, sleeper()));
  check("it is still torn down", "ok" in kept && kept.ok, true);
  check("the directory goes", existsSync(unmerged), false);
  check("the branch is kept", git(main, "branch", "--list", "unmerged").trim().replace("* ", ""), "unmerged");
  check("and it says so", "ok" in kept && kept.ok && (kept.note ?? "").includes("was kept"), true);
  check("a real project directory is left alone", lstatSync(key(unmerged)).isDirectory(), true);
  check("and the transcripts in it", existsSync(join(key(unmerged), "a-session.jsonl")), true);


  const stubborn = tree("stubborn");
  writeFileSync(join(stubborn, "work.txt"), "unmerged, and the session is still up\n");
  git(stubborn, "add", "work.txt");
  git(stubborn, "commit", "-m", "work");

  const stubbornPid = sleeper();
  const survived = await tearDown(session(stubborn, stubbornPid, "passe-no-such-session:@1.%1"));
  check("the worktree still goes", "ok" in survived && survived.ok, true);
  check("the directory is gone", existsSync(stubborn), false);
  check(
    "both things it left are in one sentence",
    "ok" in survived && survived.ok ? survived.note : undefined,
    "the worktree is gone; `stubborn` was kept — git does not see it as merged; " +
      "the session in it would not close and is still running where it was.",
  );
  check("the session is still running", alive(stubbornPid), true);
  check("so its record is kept", existsSync(join(sessions, `${stubbornPid}.json`)), true);


  const forcedTree = tree("forced");
  writeFileSync(join(forcedTree, "README.md"), "changed\n");
  writeFileSync(join(forcedTree, "untracked.txt"), "discard me\n");
  const forcedPid = sleeper();
  const steps: string[] = [];
  const forced = await tearDown(session(forcedTree, forcedPid), true, (step) => steps.push(step));
  check("a forced teardown resets tracked and untracked changes", forced, { ok: true });
  check("and says each step as it starts it", steps, [
    "reading the worktree",
    "discarding its changes",
    "removing the worktree",
    "deleting the branch forced",
    "looking for origin/forced",
    "closing the session",
  ]);
  check("the forced worktree goes", existsSync(forcedTree), false);
  check("its merged branch goes", git(main, "branch", "--list", "forced").trim(), "");
  check("and its session ends", await gone(forcedPid), true);

  const closedTree = tree("closed");
  writeFileSync(join(closedTree, "work.txt"), "uncommitted, and it stays that way\n");
  const closedPid = sleeper();
  const closedTask = taskOf(closedTree);
  const closed = closeSession(session(closedTree, closedPid));
  check("a close says which session it closed", closed, { ok: true, note: "Closed closed." });
  check("the session ends", await gone(closedPid), true);
  check("and its record goes with it, so no row is left offering a way back", existsSync(join(sessions, `${closedPid}.json`)), false);
  check("the worktree stays", existsSync(closedTree), true);
  check("with its uncommitted work in it", existsSync(join(closedTree, "work.txt")), true);
  check("the branch stays", git(main, "branch", "--list", "closed", "--format=%(refname:short)").trim(), "closed");
  check("and nothing stamps the task as finished", torn(closedTask), null);

  const heldTree = tree("held");
  const heldPid = sleeper();
  const held = closeSession(session(heldTree, heldPid, "passe-no-such-session:@1.%1"));
  check("a pane tmux does not have closes nothing", held, {
    ok: false,
    why: "the session in held would not close and is still running where it was.",
  });
  check("the session is still running", alive(heldPid), true);
  check("and its record is kept", existsSync(join(sessions, `${heldPid}.json`)), true);
  check("the worktree is untouched either way", existsSync(heldTree), true);

  const squashed = tree("squashed");
  writeFileSync(join(squashed, "squash.txt"), "landed by a squash merge\n");
  git(squashed, "add", "squash.txt");
  git(squashed, "commit", "-m", "squash me");
  git(main, "merge", "--squash", "squashed");
  git(main, "commit", "-m", "squashed");
  const proven = await removeTree(squashed, undefined, false, false, true);
  check("a squash-merged tree goes when the landing is proven", proven, { ok: true });
  check("and its branch with it, by -D", git(main, "branch", "--list", "squashed").trim(), "");

  const resting = tree("resting");
  const parking = { cwd: resting, agent: "claude" as const, worktree: "resting", sessionId: "s-resting", pid: 4_000 };
  ask({ ...parking, mode: "park" });
  const restingKey = keyOf(resting);
  settled(restingKey);
  check("removing a tree with a parked session in it", await removeTree(resting, undefined, false), { ok: true });
  check("drops the parked session, which has nowhere to come back to", readParked(restingKey), undefined);

  const archived = tree("archived");
  const archivedKey = ask({ ...parking, cwd: archived, worktree: "archived", mode: "archive" }).key;
  await removeTree(archived, undefined, false, true);
  check("an archive request outlives the removal it asked for", readParked(archivedKey)?.mode, "archive");

  const doubted = tree("doubted");
  writeFileSync(join(doubted, "doubt.txt"), "landed by a squash merge too\n");
  git(doubted, "add", "doubt.txt");
  git(doubted, "commit", "-m", "doubt me");
  git(main, "merge", "--squash", "doubted");
  git(main, "commit", "-m", "doubted");
  const unproven = await removeTree(doubted, undefined, false, false, false);
  check("without the proof the tree still goes", "ok" in unproven && unproven.ok, true);
  check("but the branch is kept, since git alone cannot see a squash", git(main, "branch", "--list", "doubted").trim(), "doubted");
  check(
    "and the note says so",
    "ok" in unproven && unproven.ok ? unproven.note : undefined,
    "the worktree is gone; `doubted` was kept — git does not see it as merged.",
  );

  const origin = join(home, "origin.git");
  git(home, "init", "--bare", "-b", "main", origin);
  const cloned = join(home, "cloned");
  git(home, "clone", "--quiet", origin, cloned);
  writeFileSync(join(cloned, "README.md"), "# cloned\n");
  git(cloned, "add", "README.md");
  git(cloned, "commit", "-m", "first");
  git(cloned, "push", "--quiet", "-u", "origin", "main");
  const pushedTree = (name: string) => {
    const path = join(home, "worktrees", name);
    git(cloned, "worktree", "add", "-b", name, path);
    writeFileSync(join(path, `${name}.txt`), "pushed for review\n");
    git(path, "add", `${name}.txt`);
    git(path, "commit", "-m", name);
    git(path, "push", "--quiet", "-u", "origin", name);
    return path;
  };
  const onRemote = (name: string) => git(origin, "branch", "--list", name, "--format=%(refname:short)").trim();

  const reviewing = pushedTree("reviewing");
  const inReview = await removeTree(reviewing, undefined, false);
  check(
    "a pushed branch that main does not hold is kept, though it matches its upstream",
    "ok" in inReview && inReview.ok ? inReview.note : undefined,
    "the worktree is gone; `reviewing` was kept — git does not see it as merged.",
  );
  check("locally", git(cloned, "branch", "--list", "reviewing", "--format=%(refname:short)").trim(), "reviewing");
  check("and on origin", onRemote("reviewing"), "reviewing");

  const merged = pushedTree("merged");
  git(cloned, "merge", "--quiet", "--ff-only", "merged");
  git(cloned, "push", "--quiet", "origin", "main");
  check("a pushed branch main holds goes", await removeTree(merged, undefined, false), { ok: true });
  check("locally", git(cloned, "branch", "--list", "merged").trim(), "");
  check("and on origin", onRemote("merged"), "");

  const vouched = pushedTree("vouched");
  const vouchedTip = git(vouched, "rev-parse", "HEAD").trim();
  git(cloned, "merge", "--quiet", "--squash", "vouched");
  git(cloned, "commit", "--quiet", "-m", "vouched (#7)");
  git(cloned, "push", "--quiet", "origin", "main");
  writeFileSync(ghSays, JSON.stringify([{ number: 7, headRefOid: vouchedTip, baseRefName: "main" }]));
  check("a squash-merged branch GitHub vouches for goes", await removeTree(vouched, undefined, false), { ok: true });
  check("locally", git(cloned, "branch", "--list", "vouched").trim(), "");
  check("and on origin", onRemote("vouched"), "");

  const amended = pushedTree("amended");
  writeFileSync(ghSays, JSON.stringify([{ number: 8, headRefOid: "0".repeat(40), baseRefName: "main" }]));
  const moved = await removeTree(amended, undefined, false);
  check(
    "a merged PR whose head is not the branch tip proves nothing",
    "ok" in moved && moved.ok ? moved.note : undefined,
    "the worktree is gone; `amended` was kept — git does not see it as merged.",
  );
  check("and the branch stays on origin", onRemote("amended"), "amended");
  writeFileSync(ghSays, "[]");

  console.log(fails === 0 ? "all ok" : `${fails} failed`);
} finally {
  for (const pid of children) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {}
  }
  rmSync(home, { recursive: true, force: true });
}

process.exit(fails === 0 ? 0 : 1);
