import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { installPlacesFixture } from "./fixture-machines.ts";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-worktrees-")));
process.env.HOME = home;
process.env.RELAY_QUEUE_DIR = join(home, "queue");
mkdirSync(process.env.RELAY_QUEUE_DIR, { recursive: true });
installPlacesFixture(join(home, "task"), home);

const { confirmLanded, forgetLanded, mergedPr, moved, plainWorktrees, stateWord, treeAt, worktrees } = await import("./worktrees.ts");
const { ask, forget: forgetParked, keyOf, settled } = await import("./parked.ts");
import type { Tree } from "./worktrees.ts";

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
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "passe",
      GIT_AUTHOR_EMAIL: "passe@example.invalid",
      GIT_COMMITTER_NAME: "passe",
      GIT_COMMITTER_EMAIL: "passe@example.invalid",
    },
  }).trim();
}

const calls = join(home, "calls");
const answers = join(home, "answers");
const failing = join(home, "gh-fails");
const gh = join(home, "gh");
writeFileSync(
  gh,
  `#!/bin/sh
printf '%s\\n' "$4" >> ${JSON.stringify(calls)}
if [ -e ${JSON.stringify(failing)} ]; then echo 'gh: could not reach GitHub' >&2; exit 1; fi
if [ -f ${JSON.stringify(answers)}/"$4" ]; then cat ${JSON.stringify(answers)}/"$4"; exit 0; fi
echo '[]'
`,
);
chmodSync(gh, 0o755);
mkdirSync(answers, { recursive: true });
process.env.PASSE_GH = gh;

function answer(branch: string, prs: { number: number; headRefOid: string; baseRefName: string }[]) {
  const at = join(answers, branch);
  mkdirSync(dirname(at), { recursive: true });
  writeFileSync(at, JSON.stringify(prs));
}

function asked(): string[] {
  try {
    return readFileSync(calls, "utf8").split("\n").filter(Boolean);
  } catch {
    return [];
  }
}

function forgetCalls() {
  writeFileSync(calls, "");
}

const root = join(home, "development", "worktrees");
mkdirSync(root, { recursive: true });

function repo(name: string, remote = true): string {
  const main = join(home, name);
  if (!remote) {
    mkdirSync(main);
    git(main, "init", "-b", "main");
    writeFileSync(join(main, "README.md"), "# fixture\n");
    git(main, "add", "README.md");
    git(main, "commit", "-m", "first");
    return main;
  }
  const bare = join(home, `${name}.git`);
  git(home, "init", "--bare", "-b", "main", bare);
  const seed = join(home, `${name}-seed`);
  git(home, "clone", "--quiet", bare, seed);
  writeFileSync(join(seed, "README.md"), "# fixture\n");
  git(seed, "add", "README.md");
  git(seed, "commit", "-m", "first");
  git(seed, "push", "--quiet", "origin", "main");
  git(home, "clone", "--quiet", bare, main);
  return main;
}

function tree(main: string, name: string, branch = name): string {
  const path = join(root, basename(main), name);
  mkdirSync(dirname(path), { recursive: true });
  git(main, "worktree", "add", "--quiet", "-b", branch, path);
  return path;
}

function commit(at: string, file: string): string {
  writeFileSync(join(at, file), `${file}\n`);
  git(at, "add", file);
  git(at, "commit", "--quiet", "-m", `add ${file}`);
  return git(at, "rev-parse", "HEAD");
}

function squash(main: string, branch: string): void {
  git(main, "merge", "--squash", branch);
  git(main, "commit", "--quiet", "-m", `squash ${branch}`);
}

function named(list: Tree[], name: string): Tree {
  const found = list.find((t) => t.name === name);
  if (!found) throw new Error(`${name} is not in the list`);
  return found;
}

const sketch = (t: Tree) => [t.landed, t.pr ?? null, t.finished];

try {
  const cab = repo("cab");
  const atMain = tree(cab, "at-main");

  const merged = tree(cab, "merged");
  commit(merged, "merged.txt");
  git(cab, "merge", "--quiet", "--no-ff", "-m", "merge merged", "merged");

  const squashed = tree(cab, "squashed", "feat/squashed");
  const squashedHead = commit(squashed, "squashed.txt");
  squash(cab, "feat/squashed");

  const elsewhere = tree(cab, "elsewhere", "feat/elsewhere");
  const elsewhereHead = commit(elsewhere, "elsewhere.txt");
  squash(cab, "feat/elsewhere");

  const unmerged = tree(cab, "unmerged");
  commit(unmerged, "unmerged.txt");

  const dirtyLanded = tree(cab, "dirty-landed");
  writeFileSync(join(dirtyLanded, "scratch.txt"), "half a thought\n");

  const dirtyUnlanded = tree(cab, "dirty-unlanded", "feat/dirty-unlanded");
  commit(dirtyUnlanded, "dirty-unlanded.txt");
  writeFileSync(join(dirtyUnlanded, "scratch.txt"), "half a thought\n");

  const held = tree(cab, "held");

  const detached = tree(cab, "detached");
  git(detached, "checkout", "--quiet", "--detach");

  const lost = tree(cab, "lost");
  rmSync(join(cab, ".git", "worktrees", "lost"), { recursive: true, force: true });

  git(cab, "push", "--quiet", "origin", "main");

  const lonely = repo("lonely", false);
  const inMain = tree(lonely, "in-main");
  const offMain = tree(lonely, "off-main");
  commit(offMain, "off-main.txt");

  answer("feat/squashed", [{ number: 3608, headRefOid: squashedHead, baseRefName: "main" }]);
  answer("feat/elsewhere", [{ number: 3609, headRefOid: elsewhereHead, baseRefName: "develop" }]);

  forgetCalls();
  const read = await worktrees([{ sessionId: "s-held", cwd: held }]);
  check("every linked directory under the root is listed", read.map((t) => `${t.repo}/${t.name}`).sort(), [
    "cab/at-main", "cab/detached", "cab/dirty-landed", "cab/dirty-unlanded", "cab/elsewhere", "cab/held", "cab/lost", "cab/merged", "cab/squashed", "cab/unmerged",
    "lonely/in-main", "lonely/off-main",
  ]);
  check("nothing asks GitHub while the list is read", asked(), []);
  check("a tree at main's commit is finished by history", sketch(named(read, "at-main")), ["history", null, true]);
  check("a tree merged by a merge commit is finished by history", sketch(named(read, "merged")), ["history", null, true]);
  check("a detached tree at main's commit is finished by history, with no branch", [named(read, "detached").branch ?? null, ...sketch(named(read, "detached"))], [null, "history", null, true]);
  check("history alone cannot see a squash merge", sketch(named(read, "squashed")), ["no", null, false]);
  check("an unmerged commit is not landed", sketch(named(read, "unmerged")), ["no", null, false]);
  check("a dirty tree at main is landed but not finished", sketch(named(read, "dirty-landed")), ["history", null, false]);
  check("a tree with a session in it is landed but not finished", [named(read, "held").session, ...sketch(named(read, "held"))], ["s-held", "history", null, false]);
  check("a directory git has forgotten is neither", sketch(named(read, "lost")), ["forgotten", null, false]);
  check("and it reads as a tree with no branch and no commit", [named(read, "lost").branch, named(read, "lost").head, named(read, "lost").committedAt], [null, null, 0]);
  check("a repo with no remote lands in its local main", sketch(named(read, "in-main")), ["history", null, true]);
  check("and a branch off that main is not landed", sketch(named(read, "off-main")), ["no", null, false]);
  check("the head is the commit the tree sits on", named(read, "squashed").head, squashedHead);

  const confirmed = await confirmLanded(read);
  check("GitHub is asked only about the clean trees history cannot vouch for, in a repo with a remote", asked().sort(), ["feat/elsewhere", "feat/squashed", "unmerged"]);
  check("a merged PR at exactly the tree's commit into main finishes it", sketch(named(confirmed, "squashed")), ["github", 3608, true]);
  check("a PR merged into another branch does not", sketch(named(confirmed, "elsewhere")), ["no", null, false]);
  check("no PR leaves it unlanded", sketch(named(confirmed, "unmerged")), ["no", null, false]);
  check("the dirty unlanded tree was never asked about", sketch(named(confirmed, "dirty-unlanded")), ["no", null, false]);
  check("history marks are untouched", sketch(named(confirmed, "at-main")), ["history", null, true]);

  forgetCalls();
  const again = await worktrees();
  check("a yes is remembered for the commit, so the next read carries it without asking", [sketch(named(again, "squashed")), asked()], [["github", 3608, true], []]);
  const one = await treeAt(squashed);
  check("one tree read alone carries it too", one ? sketch(one) : null, ["github", 3608, true]);
  check("a no is asked again next time", (await confirmLanded(again), asked().sort()), ["feat/elsewhere", "unmerged"]);

  const marked = await confirmLanded(await worktrees([{ sessionId: "s-held", cwd: held }]));
  check("the row's word", [stateWord(named(marked, "squashed")), stateWord(named(marked, "at-main")), stateWord(named(marked, "lost")), stateWord(named(marked, "unmerged"))], ["finished #3608", "finished", "forgotten", "clean"]);
  const plain = plainWorktrees(marked, Date.now());
  check("the header counts the finished trees beside the held and the working", plain.split("\n")[0], "PASSE WORKTREES — 12 worktrees, 1 with a session in them, 2 holding work, 5 finished");
  check("a finished row says so with its PR", plain.includes("feat/squashed · finished #3608"), true);
  check("a forgotten row says so", plain.includes("no branch · forgotten"), true);
  check("a held row still says what ⌃D would take", plain.includes("held · a session is running in it and will be killed"), true);

  const atMainPath = named(marked, "at-main").path;
  const parking = { cwd: atMainPath, mode: "park" as const, agent: "claude" as const, worktree: "at-main", sessionId: "s-parked", pid: 4_000 };
  ask(parking);
  const asking = await treeAt(atMainPath);
  check("a tree whose session is asked to park is not finished", asking ? [asking.parked, asking.finished] : null, [true, false]);
  settled(keyOf(atMainPath));
  const resting = await treeAt(atMainPath);
  check("nor is one whose session is parked", resting ? [resting.parked, resting.finished] : null, [true, false]);
  check("and its row says what ⌃D would drop", resting ? plainWorktrees([resting], Date.now()).includes("at-main · a parked session in it will be dropped") : null, true);
  check("and moved() sees the park", resting ? moved(named(marked, "at-main"), resting) : null, true);
  ask({ ...parking, mode: "archive" });
  const archiving = await treeAt(atMainPath);
  check("an archive request does not hold the tree", archiving ? [archiving.parked, archiving.finished] : null, [false, true]);
  forgetParked(keyOf(atMainPath));

  commit(squashed, "later.txt");
  const movedOn = await treeAt(squashed);
  check("a new commit on the branch voids the yes", movedOn ? sketch(movedOn) : null, ["no", null, false]);
  check("and moved() sees the head change", one && movedOn ? moved(one, movedOn) : null, true);

  forgetLanded();
  const forgot = await worktrees();
  check("forgetLanded() drops every remembered yes", sketch(named(forgot, "squashed")), ["no", null, false]);

  {
    process.env.PASSE_GH = join(home, "there-is-no-gh-here");
    forgetCalls();
    const without = await confirmLanded(await worktrees());
    check("with no gh on the machine, nothing is asked", asked(), []);
    check("and a clean unlanded tree in a repo with a remote is unknown, not no", sketch(named(without, "unmerged")), ["unknown", null, false]);
    check("while a repo with no remote is left alone", sketch(named(without, "off-main")), ["no", null, false]);
    process.env.PASSE_GH = gh;
  }

  {
    writeFileSync(failing, "");
    const down = await confirmLanded(await worktrees());
    check("a gh that fails leaves the tree unknown", sketch(named(down, "unmerged")), ["unknown", null, false]);
    rmSync(failing);
  }

  const rows = JSON.stringify([
    { number: 1, headRefOid: "aaa", baseRefName: "main" },
    { number: 2, headRefOid: "bbb", baseRefName: "main" },
    { number: 3, headRefOid: "bbb", baseRefName: "develop" },
  ]);
  check("mergedPr picks the PR whose head and base both match", mergedPr(rows, "bbb", "main"), 2);
  check("a head nobody merged is no PR", mergedPr(rows, "ccc", "main"), undefined);
  check("a base other than main is no PR", mergedPr(rows, "bbb", "release"), undefined);
  check("gh saying nothing is no PR", mergedPr("", "aaa", "main"), undefined);
  check("gh saying something else is no PR", mergedPr('{"message":"not found"}', "aaa", "main"), undefined);

  console.log(fails === 0 ? "all ok" : `${fails} failed`);
} finally {
  rmSync(home, { recursive: true, force: true });
}

process.exit(fails === 0 ? 0 : 1);
