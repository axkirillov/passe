import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-archive-git-")));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
process.env.GIT_AUTHOR_NAME = "passe Test";
process.env.GIT_AUTHOR_EMAIL = "test@passe.invalid";
process.env.GIT_COMMITTER_NAME = "passe Test";
process.env.GIT_COMMITTER_EMAIL = "test@passe.invalid";

const { capture, captureFromTip, dropBranch, rebuild, unpin } = await import("./archive-git.ts");
const { refFor } = await import("./archived.ts");
const { binary } = await import("./git.ts");

const git = binary();
if (!git) {
  console.log("skip  no git on this machine");
  process.exit(0);
}

const at = (cwd: string, ...args: string[]) =>
  execFileSync(git, ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const quiet = (cwd: string, ...args: string[]) => {
  try { return { ok: true, out: execFileSync(git!, ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }) }; }
  catch { return { ok: false, out: "" }; }
};

const main = join(home, "repos", "demo");
const trees = join(home, "trees");

function write(dir: string, name: string, text: string): void {
  mkdirSync(join(dir, name, ".."), { recursive: true });
  writeFileSync(join(dir, name), text);
}

try {
  mkdirSync(main, { recursive: true });
  at(main, "init", "-b", "main");
  at(main, "config", "commit.gpgsign", "false");
  write(main, "tracked.txt", "one\n");
  write(main, "staged.txt", "kept\n");
  write(main, "shared.txt", "theirs-base\n");
  at(main, "add", "-A");
  at(main, "commit", "-m", "first");

  at(main, "worktree", "add", "-b", "feat/work", join(trees, "work"));
  const work = join(trees, "work");
  write(work, "tracked.txt", "changed in the tree\n");
  write(work, "staged.txt", "changed and staged\n");
  at(work, "add", "staged.txt");
  write(work, "loose.txt", "never tracked\n");
  const head = at(work, "rev-parse", "HEAD").trim();

  const held = await capture(work, "the-work");
  assert.equal(held.ok, true, held.ok ? "" : held.why);
  assert.equal(held.state.main, main);
  assert.equal(held.state.branch, "feat/work");
  assert.equal(held.state.head, head);
  assert.equal(held.state.headRef, refFor("the-work", "head"));
  assert.equal(held.state.stashRef, refFor("the-work", "stash"));
  assert.ok(held.state.stash);
  console.log("ok   capture finds the main checkout, the branch and the commit, and builds a stash");

  assert.equal(at(main, "stash", "list").trim(), "", "the shared stash stack is untouched");
  assert.equal(quiet(main, "rev-parse", "--verify", "refs/stash").ok, false, "no refs/stash was written");
  console.log("ok   nothing was pushed onto the stash stack any other worktree could pop");

  assert.equal(at(main, "rev-parse", held.state.headRef).trim(), head);
  assert.equal(at(main, "rev-parse", held.state.stashRef!).trim(), held.state.stash);
  const parents = at(main, "rev-list", "--parents", "-n", "1", held.state.stash!).trim().split(" ");
  assert.equal(parents.length, 4, "the stash keeps git's own shape: work, index and untracked");
  assert.equal(parents[1], head);
  console.log("ok   both refs are pinned and the stash has git's three parents");

  assert.equal(at(work, "status", "--porcelain").trim().length > 0, true, "capture leaves the tree as it found it");

  at(main, "worktree", "remove", "--force", work);
  assert.equal(existsSync(work), false);

  assert.equal(await dropBranch(main, undefined), undefined, "there is no branch to drop on a detached tree");
  assert.equal(await dropBranch(main, "feat/work"), undefined);
  assert.equal(quiet(main, "show-ref", "--verify", "--quiet", "refs/heads/feat/work").ok, false);
  assert.ok(await dropBranch(main, "feat/never-was"), "a branch that is not there is reported, not swallowed");
  console.log("ok   dropBranch takes the branch an archived session was on, merged or not");

  const back = await rebuild({ cwd: work, main, branch: "feat/work", head, stash: held.state.stash, stashRef: held.state.stashRef });
  assert.deepEqual(back, { ok: true, branch: "recreated", applied: "clean" });
  assert.equal(at(work, "rev-parse", "--abbrev-ref", "HEAD").trim(), "feat/work");
  assert.equal(at(work, "rev-parse", "HEAD").trim(), head, "cut again at the commit the stash was cut from");
  assert.equal(readFileSync(join(work, "tracked.txt"), "utf8"), "changed in the tree\n");
  assert.equal(readFileSync(join(work, "loose.txt"), "utf8"), "never tracked\n");
  assert.equal(readFileSync(join(work, "staged.txt"), "utf8"), "changed and staged\n");
  assert.deepEqual(at(work, "status", "--porcelain").split("\n").filter(Boolean).sort(), [
    " M staged.txt",
    " M tracked.txt",
    "?? loose.txt",
  ]);
  console.log("ok   rebuild cuts the branch again at the archived commit, with tracked, staged and untracked work restored");
  console.log("ok   what was staged comes back as an unstaged change: the tree is restored, the index is not");

  await unpin(main, [held.state.headRef, held.state.stashRef]);
  assert.equal(quiet(main, "rev-parse", "--verify", held.state.headRef).ok, false);
  assert.equal(quiet(main, "rev-parse", "--verify", held.state.stashRef!).ok, false);
  await unpin(main, [undefined, held.state.headRef]);
  console.log("ok   unpin drops the refs it is given and ignores the ones it is not");

  const again = await rebuild({ cwd: work, main, branch: "feat/work", head });
  assert.equal(again.ok, false);
  assert.match(again.ok ? "" : again.why, /occupied again/);
  at(main, "worktree", "remove", "--force", work);
  console.log("ok   rebuild refuses a path something else has taken");

  const standing = await rebuild({ cwd: work, main, branch: "feat/work", head });
  assert.deepEqual(standing, { ok: true, branch: "kept", applied: "none" });
  assert.equal(at(work, "rev-parse", "--abbrev-ref", "HEAD").trim(), "feat/work");
  at(main, "worktree", "remove", "--force", work);
  at(main, "branch", "-D", "feat/work");
  console.log("ok   a branch name back at the archived commit is checked out as it stands");

  mkdirSync(join(trees, "clean"), { recursive: true });
  rmSync(join(trees, "clean"), { recursive: true });
  at(main, "worktree", "add", "-b", "feat/clean", join(trees, "clean"));
  const clean = join(trees, "clean");
  const held2 = await capture(clean, "the-clean");
  assert.equal(held2.ok, true);
  assert.equal(held2.state.stash, undefined);
  assert.equal(held2.state.stashRef, undefined);
  at(main, "worktree", "remove", "--force", clean);
  at(main, "branch", "-D", "feat/clean");
  const back2 = await rebuild({ cwd: clean, main, branch: "feat/clean", head: held2.state.head });
  assert.deepEqual(back2, { ok: true, branch: "recreated", applied: "none" });
  assert.equal(at(clean, "rev-parse", "--abbrev-ref", "HEAD").trim(), "feat/clean");
  at(main, "worktree", "remove", "--force", clean);
  at(main, "branch", "-D", "feat/clean");
  console.log("ok   a clean worktree needs no stash, and comes back as the bare archived commit");

  at(main, "worktree", "add", "-b", "feat/moved", join(trees, "moved"));
  const moved = join(trees, "moved");
  write(moved, "shared.txt", "mine\n");
  const held3 = await capture(moved, "the-moved");
  assert.equal(held3.ok, true);
  at(main, "worktree", "remove", "--force", moved);

  at(main, "worktree", "add", join(trees, "someone-else"), "feat/moved");
  write(join(trees, "someone-else"), "shared.txt", "theirs\n");
  at(join(trees, "someone-else"), "commit", "-am", "the name was taken again and moved on");
  at(main, "worktree", "remove", "--force", join(trees, "someone-else"));

  const back3 = await rebuild({ cwd: moved, main, branch: "feat/moved", head: held3.state.head, stash: held3.state.stash, stashRef: held3.state.stashRef });
  assert.equal(back3.ok, false);
  assert.match(back3.ok ? "" : back3.why, /`feat\/moved` exists again/);
  assert.match(back3.ok ? "" : back3.why, new RegExp(held3.state.head.slice(0, 12)));
  assert.equal(existsSync(moved), false, "nothing was put back");
  assert.equal(quiet(main, "rev-parse", "--verify", held3.state.stashRef!).ok, true, "a refusal leaves the stash pinned");
  console.log("ok   a branch name taken again at another commit refuses the restore and puts nothing back");

  const notThere = await capture(join(home, "nowhere"), "k");
  assert.equal(notThere.ok, false);
  assert.match(notThere.ok ? "" : notThere.why, /not there any more/);

  const theMain = await capture(main, "k");
  assert.equal(theMain.ok, false);
  assert.match(theMain.ok ? "" : theMain.why, /main checkout/);

  const noRepo = join(home, "plain");
  mkdirSync(noRepo, { recursive: true });
  const outside = await capture(noRepo, "k");
  assert.equal(outside.ok, false);
  console.log("ok   capture refuses a missing directory, the main checkout and a path outside any repository");

  const noCommit = await rebuild({ cwd: join(trees, "never"), main, branch: "feat/never", head: "0".repeat(40) });
  assert.equal(noCommit.ok, false);
  assert.match(noCommit.ok ? "" : noCommit.why, /no longer in the repository/);

  const noMain = await rebuild({ cwd: join(trees, "never"), main: join(home, "gone"), head: "0".repeat(40) });
  assert.equal(noMain.ok, false);
  assert.match(noMain.ok ? "" : noMain.why, /no repository to put the worktree back into/);
  console.log("ok   rebuild refuses a collected commit and a repository that has gone");

  const places = { root: join(home, "worktrees"), repos: join(home, "repos") };
  const gonePath = join(places.root, "demo", "removed-early");
  const fromTip = await captureFromTip(gonePath, "removed-early", places);
  assert.equal(fromTip.ok, true, fromTip.ok ? "" : fromTip.why);
  assert.equal(fromTip.state.main, main);
  assert.equal(fromTip.state.fromTip, true);
  assert.equal(fromTip.state.head, at(main, "rev-parse", "main").trim());
  assert.equal(at(main, "rev-parse", fromTip.state.headRef).trim(), fromTip.state.head);
  write(main, "later.txt", "advanced main\n");
  at(main, "add", "later.txt");
  at(main, "commit", "-m", "later on main");
  const newerTip = at(main, "rev-parse", "main").trim();
  const rebuiltTip = await rebuild({ cwd: gonePath, main, head: fromTip.state.head, fromTip: true });
  assert.deepEqual(rebuiltTip, { ok: true, branch: "recreated", applied: "none" });
  assert.equal(at(gonePath, "rev-parse", "HEAD").trim(), newerTip, "fromTip restores at the current default branch tip");
  assert.equal(at(gonePath, "rev-parse", "--abbrev-ref", "HEAD").trim(), "feat/removed-early");
  at(main, "worktree", "remove", "--force", gonePath);
  const rebuiltAgain = await rebuild({ cwd: gonePath, main, head: fromTip.state.head, fromTip: true });
  assert.deepEqual(rebuiltAgain, { ok: true, branch: "recreated", applied: "none" });
  assert.equal(at(gonePath, "rev-parse", "--abbrev-ref", "HEAD").trim(), "feat/removed-early-2", "when feat/<worktree> already exists, fromTip picks a free branch name");
  at(main, "worktree", "remove", "--force", gonePath);
  at(main, "branch", "-D", "feat/removed-early");
  at(main, "branch", "-D", "feat/removed-early-2");
  await unpin(main, [fromTip.state.headRef]);
  console.log("ok   captureFromTip and fromTip rebuild resolve main, pin the tip, and restore onto a fresh branch at current tip");

  assert.equal(at(main, "stash", "list").trim(), "", "the shared stash stack is still untouched at the end");
  console.log("\nall ok");
} finally {
  rmSync(home, { recursive: true, force: true });
}
