import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "passe-rename-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { installRequests } = await import("./fixture-requests.ts");
installRequests(process.env.RELAY_QUEUE_DIR);

const { carry, longest, nameOf, rename, tidy } = await import("./rename.ts");
const { slug } = await import("./about.ts");
const { tasksDir } = await import("@axkirillov/relay-contract/paths");

let fails = 0;
function check(label: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${label}`);
  fails++;
  console.log(`FAIL ${label}\n     got  ${g}\n     want ${w}`);
}

function tree(repo: string, name: string): string {
  const path = join(home, "repos", "worktrees", repo, name);
  mkdirSync(path, { recursive: true });
  writeFileSync(join(path, ".git"), "gitdir: /somewhere\n");
  return path;
}

const one = tree("passe", "rename-session-in-line-pane");
const two = tree("billing", "proj-101-refund-fix");

check("a tree with no name reads as unnamed", nameOf(one), undefined);
check("naming it gives the name back", rename(one, "the flaky test hunt"), "the flaky test hunt");
check("and reading it says the same", nameOf(one), "the flaky test hunt");
check(
  "the name is a file beside the priority mark",
  readFileSync(join(tasksDir(), slug(one), "name"), "utf8"),
  "the flaky test hunt\n",
);
check(
  "the directory says which worktree it stands for, as relay's ledger does",
  readFileSync(join(tasksDir(), slug(one), "task"), "utf8"),
  one + "\n",
);
check("naming one tree leaves the other alone", nameOf(two), undefined);

check("renaming replaces the name", rename(one, "refund fix"), "refund fix");
check("which is what it reads as", nameOf(one), "refund fix");

check("an empty name clears it", rename(one, ""), undefined);
check("and the tree is unnamed again", nameOf(one), undefined);
check("the file is gone with it", exists(join(tasksDir(), slug(one), "name")), false);
check("clearing a name that is not there is not an error", rename(one, "   "), undefined);
check("the directory outlives the name, as the ledger's directories do", exists(join(tasksDir(), slug(one))), true);

check("spaces at the edges are trimmed", rename(one, "  spaced out  "), "spaced out");
check("runs of whitespace collapse to one", rename(one, "two\t\tspaces\n\nhere"), "two spaces here");
check("control characters do not reach the file", tidy(`a${String.fromCharCode(0)}b${String.fromCharCode(7)}c`), "a b c");
check("a name of only whitespace is no name", tidy(" \t\n "), "");
check(`a long name is cut to ${longest}`, rename(one, "x".repeat(200))!.length, longest);
check("and cutting never leaves a trailing space", tidy("y".repeat(longest - 1) + " tail"), "y".repeat(longest - 1));

rename(one, "the flaky test hunt");
rename(two, "");
carry(one, two);
check("a move carries the name to the tree it lands in", nameOf(two), "the flaky test hunt");
check("and the tree it came from still has it", nameOf(one), "the flaky test hunt");

const three = tree("passe", "never-named");
carry(three, two);
check("carrying from an unnamed tree leaves the destination as it was", nameOf(two), "the flaky test hunt");
carry(two, two);
check("carrying a tree onto itself is nothing", nameOf(two), "the flaky test hunt");
check("no directory is made for a tree that was never named", exists(join(tasksDir(), slug(three))), false);

const a = tree("alpha", "fix");
const b = tree("beta", "fix");
rename(a, "alpha's fix");
check("two same-named worktrees keep separate names", [nameOf(a), nameOf(b)], ["alpha's fix", undefined]);

check(
  "a torn ledger entry reads as unnamed rather than throwing",
  nameOf(join(home, "repos", "worktrees", "gone", "never-existed")),
  undefined,
);

mkdirSync(join(tasksDir(), slug(b)), { recursive: true });
writeFileSync(join(tasksDir(), slug(b), "name"), "  \n");
check("a file holding only whitespace reads as unnamed", nameOf(b), undefined);

check("a named directory holds the name and the task", readdirSync(join(tasksDir(), slug(a))).sort(), ["name", "task"]);

assert.equal(rename(b, ""), undefined);
assert.equal(rename(b, ""), undefined);
mkdirSync(join(tasksDir(), slug(b), "name"));
assert.throws(() => rename(b, ""), /directory|EISDIR/i);

function exists(path: string): boolean {
  try {
    return !!statSync(path);
  } catch {
    return false;
  }
}

console.log(fails === 0 ? "\nall ok" : `\n${fails} failed`);
process.exit(fails === 0 ? 0 : 1);
