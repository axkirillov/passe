import { mkdirSync, mkdtempSync, readdirSync, realpathSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-logs-")));
process.env.HOME = home;
process.env.RELAY_QUEUE_DIR = join(home, "queue");

const { logs, logsSliced } = await import("./logs.ts");
const { first, open, save } = await import("./log.ts");
const { slug } = await import("./about.ts");
const { roundDir, logDir } = await import("./paths.ts");

let fails = 0;
function check(label: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${label}`);
  fails++;
  console.log(`FAIL ${label}\n     got  ${g}\n     want ${w}`);
}

const physical = join(home, "development", "worktrees");
mkdirSync(join(home, "repos"), { recursive: true });
mkdirSync(physical, { recursive: true });
symlinkSync(physical, join(home, "repos", "worktrees"));

function wrote(id: string, text: string, at: number): string {
  const parts = text.split(/\n(?=## )/);
  const dir = logDir(id);
  mkdirSync(dir, { recursive: true });
  const listed: string[] = [];
  parts.forEach((part, i) => {
    const file = `${i}.md`;
    listed.push(`- [${/^#+\s+(.*)$/m.exec(part)?.[1] ?? file}](${file})`);
    writeFileSync(join(dir, file), part);
    utimesSync(join(dir, file), at, at);
  });
  const summary = join(dir, "SUMMARY.md");
  writeFileSync(summary, `# ${/^#\s+(.*)$/m.exec(text)?.[1] ?? id}\n\n${listed.join("\n")}\n`);
  utimesSync(summary, at, at);
  return dir;
}

function aged(id: string, at: number) {
  for (const entry of readdirSync(logDir(id))) {
    utimesSync(join(logDir(id), entry), at, at);
  }
}

function ranRound(id: string, worktree: string) {
  const dir = roundDir(id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "worktree"), worktree + "\n");
}

const held = join(physical, "passe", "log-search-open");
mkdirSync(held, { recursive: true });
writeFileSync(join(held, ".git"), "gitdir: /somewhere/.git/worktrees/log-search-open\n");
open(held);
save(first(slug(held))!, "# The card on screen\n\nIt has never been rendered.\n");
save(join(logDir(slug(held)), "SUMMARY.md"), "# The card on screen\n\n- [The card on screen](prompted.md)\n");
aged(slug(held), 4000);

const refund = join(physical, "billing", "proj-101-refund-fix");
mkdirSync(refund, { recursive: true });
const through = join(home, "repos", "worktrees", "billing", "proj-101-refund-fix");
wrote(slug(through), "# Refund fix\n\nthe amount goes back.\n", 3000);

const roundId = "20260908-143748-make-all-logs-searchable-and-openable-from";
ranRound(roundId, join(physical, "passe", "torn-down"));
wrote(roundId, "# Make all logs searchable\n\nthirteen of them today.\n", 2000);

const orphan = "api-backend-webhook-cart-selection-bfa7d3";
wrote(orphan, "# Webhook cart selection\n\nno round ever ran.\n", 1000);

const books = logs([{ sessionId: "s-held", task: held }]);
check("sliced listing preserves legacy, symlink and orphan resolution", await logsSliced([{ sessionId: "s-held", task: held }], async () => {}), books);

check("every log on disk is in the read", books.length, 4);
check("newest written first", books.map((b) => b.id), [slug(held), slug(through), roundId, orphan]);
check("a row says the log's own first heading", books.map((b) => b.title), [
  "The card on screen",
  "Refund fix",
  "Make all logs searchable",
  "Webhook cart selection",
]);
check("the live session is on the log it claimed", books[0].session, "s-held");
check("and no other row claims one", books.slice(1).map((b) => b.session), [undefined, undefined, undefined]);
check("that row's task is the worktree the session is in", books[0].task, "passe/log-search-open");

check("a slug id resolves through the symlink spelling", books[1].cwd, through);
check("so the row can say whose tree it is", books[1].task, "billing/proj-101-refund-fix");
check("and a tree that is there is not gone", books[1].gone, undefined);

check("a round's worktree is read off the round", books[2].task, "passe/torn-down");
check("and a torn-down one is marked gone", books[2].gone, true);

check("a log with no tree written down resolves to neither", [books[3].task, books[3].cwd, books[3].gone], [
  undefined,
  undefined,
  undefined,
]);
check("a row counts its pages", books.map((b) => b.parts), [1, 1, 1, 1]);
check("and points at the page that opens", books[0].entry, join(logDir(slug(held)), "prompted.md"));
check("every body rides in with the list", books.map((b) => b.text.split("\n")[2]), [
  "It has never been rendered.",
  "the amount goes back.",
  "thirteen of them today.",
  "no round ever ran.",
]);

let beats = 0;
logs([], () => beats++);
check("the read gives the window a beat", beats > 0, true);

const stranger = logs([{ sessionId: "s", task: join(home, "nowhere") }]);
check("a session whose worktree claims nothing marks no row", stranger.some((b) => b.session), false);

console.log(fails === 0 ? "\nall ok" : `\n${fails} failed`);
process.exit(fails === 0 ? 0 : 1);
