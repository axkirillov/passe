import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-about-")));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { installRequests } = await import("./fixture-requests.ts");
installRequests(process.env.RELAY_QUEUE_DIR);

const { name, requestedFrom, rounds, slug, taskOf, tilde } = await import("./about.ts");
const { tasksDir } = await import("@axkirillov/relay-contract/paths");

let fails = 0;
function check(label: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${label}`);
  fails++;
  console.log(`FAIL ${label}\n     got  ${g}\n     want ${w}`);
}

const repo = join(home, "repos", "worktrees", "billing", "proj-101-refund-fix");
mkdirSync(repo, { recursive: true });
writeFileSync(join(repo, ".git"), "gitdir: /somewhere/.git/worktrees/proj-101\n");

function round(task: string, id: string) {
  const dir = join(tasksDir(), slug(task));
  mkdirSync(dir, { recursive: true });
  symlinkSync(join(home, id), join(dir, id));
}

function ran(id: string, cwd: string) {
  mkdirSync(join(home, id), { recursive: true });
  writeFileSync(join(home, id, "meta.json"), JSON.stringify({ id, cwd }));
}

check("the root of a worktree is the task", taskOf(repo), repo);
check("so is anywhere under it", taskOf(join(repo, "src", "deep")), repo);
check("with no checkout above it, the directory is the task", taskOf(join(home, "loose")), join(home, "loose"));
const linked = join(home, "reached-through-a-link");
symlinkSync(join(home, "repos", "worktrees", "billing"), linked);
check(
  "a worktree reached through a symlink is the same task",
  taskOf(join(linked, "proj-101-refund-fix")),
  repo,
);
check(
  "so it is one directory in the ledger, not two",
  slug(taskOf(join(linked, "proj-101-refund-fix"))),
  slug(repo),
);
check("the task is said the way the human says it", name(repo), "billing/proj-101-refund-fix");

check("named for what the human calls it, and its path", slug("/Users/me/repos/worktrees/billing/proj-101-refund-fix"), "billing-proj-101-refund-fix-6c4670");
check(
  "two checkouts ending the same way are still two tasks",
  slug(join(home, "a", "fix")) === slug(join(home, "b", "fix")),
  false,
);

check("a task nobody has relayed has no rounds", rounds(repo), []);
round(repo, "20260818-133855-progress-report-ui");
round(repo, "20260818-134719-doc2-head");
round(repo, "about-leftovers-are-not-rounds");
check("only stamped entries are rounds", rounds(repo).length, 2);
check("oldest first", rounds(repo).map((r) => r.id.slice(9, 15)), ["133855", "134719"]);
check("the stamp in the name is the time it went up", rounds(repo)[0]!.at.getHours(), 13);

ran("20260818-134719-doc2-head", join(repo, "src"));
check("the round says which directory it was relayed from", requestedFrom("20260818-134719-doc2-head"), join(repo, "src"));
check("a round that recorded nothing says nothing", requestedFrom("20260818-133855-progress-report-ui"), null);

check("a path under home is spelled the way the human spells it", tilde(join(homedir(), "x", "y")), "~/x/y");
check("one outside it is left alone", tilde("/opt/x"), "/opt/x");

console.log(fails === 0 ? "\nall ok" : `\n${fails} failed`);
process.exit(fails === 0 ? 0 : 1);
