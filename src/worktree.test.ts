import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { baseBranch, createWorktree, expoName, fetchOrigin, git, pickBase, requireWorktree } from "./worktree.ts";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-worktree-")));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi");
const central = join(home, "worktrees");
const who = ["-c", "user.name=Test", "-c", "user.email=test@example.invalid"];
function origin(name: string, branch: string): string {
  const bare = join(home, `${name}.git`);
  git(home, "init", "--bare", "-b", branch, bare);
  const seed = join(home, `${name}-seed`);
  git(home, "clone", "--quiet", bare, seed);
  git(seed, ...who, "commit", "--allow-empty", "-m", "initial");
  git(seed, "push", "--quiet", "origin", `HEAD:${branch}`);
  return seed;
}
function repo(name: string, branch: string): string {
  origin(name, branch);
  const path = join(home, name);
  git(home, "clone", "--quiet", join(home, `${name}.git`), path);
  return path;
}
function advance(name: string, branch: string): string {
  const seed = join(home, `${name}-seed`);
  git(seed, ...who, "commit", "--allow-empty", "-m", "later");
  git(seed, "push", "--quiet", "origin", `HEAD:${branch}`);
  return git(seed, "rev-parse", "HEAD");
}
try {
  const has = (...present: string[]) => (ref: string) => present.includes(ref);
  assert.equal(pickBase("refs/remotes/origin/main", true, has("refs/remotes/origin/main", "refs/heads/main")), "refs/remotes/origin/main");
  assert.equal(pickBase("refs/remotes/origin/work", true, has("refs/remotes/origin/work")), "refs/remotes/origin/work", "origin/HEAD wins whatever it names");
  assert.equal(pickBase("refs/remotes/origin/gone", true, has("refs/remotes/origin/master")), "refs/remotes/origin/master", "a dangling origin/HEAD falls through to the names");
  assert.equal(pickBase(undefined, false, has("refs/heads/master", "refs/remotes/origin/main")), "refs/heads/master", "with no origin the remote names do not count");
  assert.throws(() => pickBase(undefined, true, has("refs/remotes/origin/main", "refs/remotes/origin/master")), /ambiguous/);
  assert.throws(() => pickBase(undefined, false, has()), /ambiguous or missing/);
  const main = repo("first", "main");
  const instructions = join(home, "instructions.md");
  writeFileSync(instructions, "local instructions");
  symlinkSync("../instructions.md", join(main, "AGENTS.md"));
  mkdirSync(join(main, ".claude", "skills"), { recursive: true });
  writeFileSync(join(main, ".claude", "skills", "SKILL.md"), "local setup");
  const latest = advance("first", "main");
  assert.notEqual(git(main, "rev-parse", "refs/remotes/origin/main"), latest);
  const tree = createWorktree(main, "semantic-name", central);
  assert.equal(tree, join(central, "first", "semantic-name"));
  assert.equal(git(tree, "branch", "--show-current"), "feat/semantic-name");
  assert.equal(git(tree, "rev-parse", "HEAD"), latest, "a new worktree starts from origin's latest main");
  assert.ok(!existsSync(join(tree, "AGENTS.md")), "with no plugin, passe links no instructions");
  assert.ok(!existsSync(join(tree, ".claude")), "with no plugin, passe links no skills");
  assert.equal(requireWorktree(tree, central), tree);
  assert.throws(() => createWorktree(main, "semantic-name", central), /already exists/);
  assert.throws(() => createWorktree(main, "../escape", central), /kebab-case/);
  assert.throws(() => createWorktree(main, "bad;command", central), /kebab-case/);
  assert.throws(() => requireWorktree(main, central));
  mkdirSync(join(tree, "src"));
  assert.throws(() => requireWorktree(join(tree, "src"), central), /root/);
  const master = repo("second", "master");
  assert.equal(baseBranch(master), "refs/remotes/origin/master");
  const newer = advance("second", "master");
  const other = createWorktree(master, "work", central);
  assert.equal(git(other, "rev-parse", "HEAD"), newer);
  assert.notEqual(git(master, "rev-parse", "refs/heads/master"), newer, "the local branch is not the base");
  git(master, "symbolic-ref", "--delete", "refs/remotes/origin/HEAD");
  assert.equal(baseBranch(master), "refs/remotes/origin/master");
  git(master, "update-ref", "refs/remotes/origin/main", "HEAD");
  assert.throws(() => baseBranch(master), /ambiguous/);
  const remote = repo("third", "main");
  git(join(home, "third-seed"), "push", "--quiet", "origin", "HEAD:feat/collision");
  assert.throws(() => createWorktree(remote, "collision", central), /already exists/);
  mkdirSync(join(central, "third"));
  symlinkSync(join(home, "absent"), join(central, "third", "dangling"));
  assert.throws(() => createWorktree(remote, "dangling", central), /already exists/);
  const offline = repo("offline", "main");
  git(offline, "remote", "set-url", "origin", join(home, "gone.git"));
  assert.throws(() => createWorktree(offline, "stale", central), /git fetch origin failed, so no worktree was created/);
  assert.equal(existsSync(join(central, "offline")), false);
  assert.throws(() => git(offline, "rev-parse", "--verify", "refs/heads/feat/stale"));
  const raced = (failures: number, stderr: string) => {
    let calls = 0;
    const waits: number[] = [];
    const fetch = () => { calls++; if (calls <= failures) throw Object.assign(new Error("fetch"), { stderr }); };
    return { calls: () => calls, waits, run: () => fetchOrigin(offline, fetch, (ms) => waits.push(ms)) };
  };
  const brief = raced(2, "error: fetching ref refs/remotes/origin/main failed: incorrect old value provided");
  brief.run();
  assert.deepEqual([brief.calls(), brief.waits], [3, [1_000, 1_000]], "a ref race is fetched again after a pause");
  const locked = raced(3, "error: cannot lock ref 'refs/remotes/origin/main'");
  assert.throws(locked.run, /git fetch origin failed, so no worktree was created: error: cannot lock ref/);
  assert.equal(locked.calls(), 3, "a race that persists gives up after three tries");
  const denied = raced(1, "fatal: Authentication failed");
  assert.throws(denied.run, /Authentication failed/);
  assert.deepEqual([denied.calls(), denied.waits], [1, []], "any other failure gives up at once");
  const lonely = join(home, "lonely");
  mkdirSync(lonely);
  git(lonely, "init", "-b", "main");
  git(lonely, ...who, "commit", "--allow-empty", "-m", "initial");
  assert.equal(baseBranch(lonely), "refs/heads/main");
  const local = createWorktree(lonely, "none", central);
  assert.equal(git(local, "rev-parse", "HEAD"), git(lonely, "rev-parse", "main"), "a repo without origin branches from its local main");
  git(lonely, "branch", "master");
  assert.throws(() => baseBranch(lonely), /ambiguous/);
  const broken = join(home, "broken");
  mkdirSync(broken);
  git(broken, "init", "-b", "main");
  writeFileSync(join(broken, ".gitattributes"), "*.txt filter=broken\n");
  writeFileSync(join(broken, "one.txt"), "one\n");
  git(broken, "add", ".");
  git(broken, ...who, "commit", "-m", "initial");
  git(broken, "config", "filter.broken.smudge", "echo 'No space left on device' >&2; false");
  git(broken, "config", "filter.broken.required", "true");
  for (let attempt = 0; attempt < 2; attempt++) {
    assert.throws(() => createWorktree(broken, "full", central), /Not enough space for a new worktree.*Git stopped: .*No space left on device/);
    assert.equal(git(broken, "branch", "--list", "feat/full"), "", "a failed checkout leaves no branch behind");
    assert.ok(!existsSync(join(central, "broken", "full")));
  }
  const outside = join(home, "outside");
  mkdirSync(outside);
  const linked = repo("linked", "main");
  symlinkSync(outside, join(central, "linked"));
  assert.throws(() => createWorktree(linked, "escape", central), /outside/);
  assert.equal(expoName("20261106-122033-Why do I have"), "expo-20261106-122033-why-do-i-have");
} finally {
  rmSync(home, { recursive: true, force: true });
}
console.log("worktree validation, fetch before base selection, instructions, and collisions passed");
