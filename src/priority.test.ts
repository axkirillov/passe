import { mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "passe-priority-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");

const { flip, mark, marked } = await import("@axkirillov/relay-contract/priority");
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

const one = join(home, "repos", "worktrees", "passe", "priority-mark");
const two = join(home, "repos", "worktrees", "billing", "proj-101-refund-fix");
for (const tree of [one, two]) {
  mkdirSync(tree, { recursive: true });
  writeFileSync(join(tree, ".git"), "gitdir: /somewhere\n");
}

check("nothing is marked to begin with", marked(one), false);
mark(one, true);
check("the mark is a file in the task's directory in the ledger", exists(join(tasksDir(), slug(one), "priority")), true);
check("and the task reads as marked", marked(one), true);
check(
  "the directory says which worktree it stands for, as relay's ledger does",
  readFileSync(join(tasksDir(), slug(one), "task"), "utf8"),
  one + "\n",
);

mark(one, true);
check("marking a marked task leaves it marked", marked(one), true);
mark(one, false);
check("taking the mark back", marked(one), false);
mark(one, false);
check("and taking back a mark that is not there is not an error", marked(one), false);

mark(one, true);
mark(two, true);
check("both are marked", [marked(one), marked(two)], [true, true]);
mark(one, false);
check("and taking one back leaves the other", [marked(one), marked(two)], [false, true]);
mark(two, false);

check("a flip on an unmarked task marks it", flip(one), true);
check("which is what the file says", marked(one), true);
check("a flip on a marked one takes it back", flip(one), false);
check("and that is what the file says too", marked(one), false);

const fresh = join(home, "repos", "worktrees", "passe", "never-asked");
mkdirSync(fresh, { recursive: true });
writeFileSync(join(fresh, ".git"), "gitdir: /somewhere\n");
check("no directory for it", exists(join(tasksDir(), slug(fresh))), false);
mark(fresh, true);
check("marking it makes one", marked(fresh), true);
check("and the ledger has a directory that says what it is", readdirSync(join(tasksDir(), slug(fresh))).sort(), [
  "priority",
  "task",
]);
mark(fresh, false);
check("the directory outlives the mark, as the ledger's directories do", exists(join(tasksDir(), slug(fresh))), true);

const a = join(home, "repos", "worktrees", "alpha", "fix");
const b = join(home, "repos", "worktrees", "beta", "fix");
for (const tree of [a, b]) {
  mkdirSync(tree, { recursive: true });
  writeFileSync(join(tree, ".git"), "gitdir: /somewhere\n");
}
mark(a, true);
check("marking one of two same-named worktrees", [marked(a), marked(b)], [true, false]);

function exists(path: string): boolean {
  try {
    return !!statSync(path);
  } catch {
    return false;
  }
}

console.log(fails === 0 ? "\nall ok" : `\n${fails} failed`);
process.exit(fails === 0 ? 0 : 1);
