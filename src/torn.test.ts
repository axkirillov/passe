import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "passe-torn-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");

const { stamp, torn } = await import("./torn.ts");
const { slug } = await import("./about.ts");
const { tornDir } = await import("./paths.ts");

let fails = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${name}`);
  fails++;
  console.log(`FAIL ${name}\n     got  ${g}\n     want ${w}`);
}

const one = join(home, "development", "worktrees", "passe", "task-time-tracking");
const two = join(home, "development", "worktrees", "relay", "task-time-tracking");
for (const tree of [one, two]) {
  mkdirSync(tree, { recursive: true });
  writeFileSync(join(tree, ".git"), "gitdir: /somewhere\n");
}

check("nothing is stamped to begin with", torn(one), null);

const at = Date.parse("2026-09-02T11:47:55.301Z");
stamp(one, at);
check("the stamp reads back to the millisecond", torn(one)?.at, at);
check("and it is somewhere private, named for the task", tornDir().startsWith(home), true);
check(
  "the file is the slug relay's ledger and --about already use",
  readFileSync(join(tornDir(), slug(one)), "utf8"),
  JSON.stringify({ at: "2026-09-02T11:47:55.301Z", worktree: one }, null, 2) + "\n",
);
check("so the slug can be read back into a path", torn(one)?.worktree, one);

const later = at + 3_600_000;
stamp(one, later);
check("torn down twice: the later stamp wins", torn(one)?.at, later);

check("two same-named worktrees are two tasks", torn(two), null);
stamp(two, at);
check("and neither pours into the other", [torn(one)?.at, torn(two)?.at], [later, at]);

writeFileSync(join(tornDir(), slug(two)), "not json\n");
check("a mark nothing can read is absent, not zero", torn(two), null);

writeFileSync(join(tornDir(), slug(two)), JSON.stringify({ worktree: two }) + "\n");
check("a mark with no time in it is absent too", torn(two), null);

writeFileSync(join(tornDir(), slug(two)), JSON.stringify({ at: "2026-09-02T11:47:55.301Z" }) + "\n");
check("a mark that forgot its path still knows when", torn(two)?.at, at);
check("and answers with the path it was asked about", torn(two)?.worktree, two);

console.log(fails === 0 ? "\nall ok" : `\n${fails} failed`);
process.exit(fails === 0 ? 0 : 1);
