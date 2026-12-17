import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "passe-queue-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");

const { queueReads } = await import("./queue.ts");
const { askerOf, line: queue, readLine: readQueue } = await import("@axkirillov/relay-contract/queue");
const { mark } = await import("@axkirillov/relay-contract/priority");
const { queueDir } = await import("@axkirillov/relay-contract/paths");

let fails = 0;
function check(label: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${label}`);
  fails++;
  console.log(`FAIL ${label}\n     got  ${g}\n     want ${w}`);
}

const dir = queueDir();
mkdirSync(dir, { recursive: true });

function tree(repo: string, name: string): string {
  const path = join(home, "repos", "worktrees", repo, name);
  mkdirSync(path, { recursive: true });
  writeFileSync(join(path, ".git"), "gitdir: /somewhere\n");
  return path;
}

function queued(id: string, at: number, task?: string, extra: Record<string, unknown> = {}) {
  const file = join(dir, `${at}-${process.pid}.json`);
  writeFileSync(file, JSON.stringify({ pid: process.pid, id, source: `/x/${id}.md`, since: at, task, ...extra }) + "\n");
  return file;
}

function order(): (string | undefined)[] {
  return queue().map((t) => t.id);
}

async function orderLater(): Promise<(string | undefined)[]> {
  return (await readQueue()).map((t) => t.id);
}

function clear() {
  for (const t of queue()) rmSync(join(dir, t.name), { force: true });
}

const mine = tree("passe", "priority-mark");
const theirs = tree("billing", "proj-101-refund-fix");
const third = tree("web-frontend", "memory-leak");

queued("second", 2_000, theirs);
queued("first", 1_000, mine);
queued("third", 3_000, third);
check("oldest first, and the mark changes nothing while there is none", order(), ["first", "second", "third"]);

check("the read off the window's thread sees the same order", await orderLater(), ["first", "second", "third"]);

mark(third, true);
check("and the same mark", await orderLater(), ["third", "first", "second"]);
check("a marked session's document goes to the head, however long the others have waited", order(), [
  "third",
  "first",
  "second",
]);
mark(third, false);
check("and taking the mark back puts it back where it arrived", order(), ["first", "second", "third"]);

queued("marked-later", 4_000, mine);
mark(mine, true);
check("two documents from a marked session keep the order they arrived in", order(), [
  "first",
  "marked-later",
  "second",
  "third",
]);
mark(mine, false);

for (const task of [mine, theirs, third]) mark(task, true);
check("with everything marked the queue is arrival again", order(), ["first", "second", "third", "marked-later"]);
for (const task of [mine, theirs, third]) mark(task, false);

clear();

queued("no-task-old", 1_000);
queued("no-task-new", 2_000);
queued("marked", 3_000, mine);
check("a ticket with no session is normal, and arrival holds among them", order(), [
  "no-task-old",
  "no-task-new",
  "marked",
]);
mark(mine, true);
check("and a marked one still goes in front of them", order(), ["marked", "no-task-old", "no-task-new"]);
mark(mine, false);

queued("stranger", 500, join(home, "repos", "worktrees", "gone", "torn-down"));
check("a session with no ledger entry is normal", queue()[0]?.id, "stranger");
check("and it says which session it came from", queue()[0]?.task?.endsWith("torn-down"), true);

clear();

queued("stale-rank", 1_000, undefined, { rank: "idle" });
queued("plain", 2_000);
check("a rank on a ticket is ignored", order(), ["stale-rank", "plain"]);

clear();

const dead = join(dir, `1000-4194303.json`);
writeFileSync(dead, JSON.stringify({ pid: 4_194_303, id: "ghost", task: mine }) + "\n");
const old = new Date(Date.now() - 60_000);
utimesSync(dead, old, old);
mark(mine, true);
queued("live", 2_000, theirs);
check("a marked ticket whose relay has gone is swept, not promoted", order(), ["live"]);
writeFileSync(dead, JSON.stringify({ pid: 4_194_303, id: "ghost", task: mine }) + "\n");
utimesSync(dead, old, old);
check("and the read off the window's thread sweeps it too", await orderLater(), ["live"]);
check("from the folder", existsSync(dead), false);
mark(mine, false);

clear();

{
  queued("one", 1_000);
  const shown = queued("two", 2_000);
  let changes = 0;
  const reads = queueReads(() => readQueue(), () => changes++);
  check("the reader starts with what it was given", reads.latest(), []);
  reads.request();
  reads.request();
  await new Promise((done) => setTimeout(done, 50));
  check("a read lands as the latest list", reads.latest().map((t) => t.id), ["one", "two"]);
  check("a changed list calls back once, with a second request ignored while one is reading", changes, 1);
  reads.request();
  await new Promise((done) => setTimeout(done, 50));
  check("an unchanged list does not call back", changes, 1);
  const twoName = reads.latest()[1].name;
  reads.forget(twoName);
  check("a forgotten ticket leaves the list at once", reads.latest().map((t) => t.id), ["one"]);
  reads.request();
  await new Promise((done) => setTimeout(done, 50));
  check("and stays out while its file is still there", reads.latest().map((t) => t.id), ["one"]);
  rmSync(shown);
  reads.request();
  await new Promise((done) => setTimeout(done, 50));
  queued("two", 2_000);
  reads.request();
  await new Promise((done) => setTimeout(done, 50));
  check("once its file is gone, a new ticket of that name is seen again", reads.latest().map((t) => t.id), ["one", "two"]);
}

queued("detached", 1_000, undefined, { client: 4_242 });
queued("attached", 2_000);
check("a detached relay's ticket names the client that asked", queue().map((t) => [t.id, t.client]), [["detached", 4_242], ["attached", null]]);
check("and the asker is the client, or the relay itself without one", queue().map(askerOf), [4_242, process.pid]);
clear();

console.log(fails === 0 ? "\nall ok" : `\n${fails} failed`);
process.exit(fails === 0 ? 0 : 1);
