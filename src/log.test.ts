import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-log-")));
process.env.RELAY_QUEUE_DIR = join(home, "queue");

const { logPages, claim, claimed, dir, first, idOf, open, read, roundFor, save, start, summaryPath, title, touchedAt, writtenAt } =
  await import("./log.ts");
const { name, slug } = await import("./about.ts");
const { logAtDir, roundDir, logDir } = await import("./paths.ts");
const { installSessionPlugin } = await import("./fixture-session-plugins.ts");

let fails = 0;
function check(label: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${label}`);
  fails++;
  console.log(`FAIL ${label}\n     got  ${g}\n     want ${w}`);
}

const physical = join(home, "development", "worktrees", "billing", "proj-101-refund-fix");
mkdirSync(physical, { recursive: true });
writeFileSync(join(physical, ".git"), "gitdir: /somewhere/.git/worktrees/proj-101-refund-fix\n");
mkdirSync(join(home, "repos"), { recursive: true });
symlinkSync(join(home, "development", "worktrees"), join(home, "repos", "worktrees"));
const through = join(home, "repos", "worktrees", "billing", "proj-101-refund-fix");

function ranTask(id: string, worktree: string) {
  const dir = roundDir(id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "worktree"), worktree + "\n");
}

check("a log is a directory per id", dir("some-id"), logDir("some-id"));
check("its table of contents is mdbook's", summaryPath("some-id"), join(logDir("some-id"), "SUMMARY.md"));
check("and the id is read back out of the directory", idOf(dir("some-id")), "some-id");
check("as it is out of a page inside it", idOf(join(logDir("some-id"), "goal.md")), "some-id");
check("a path from anywhere else is not a log", idOf(join(home, "elsewhere", "some-id.md")), null);
check("and the claims directory is not one either", idOf(logDir("at")), null);
mkdirSync(logDir("linked-id"), { recursive: true });
symlinkSync(join(logDir("linked-id"), "..", "..", ".."), join(home, "legacy-home"), "dir");
check("a log reached through a linked home still names its task", idOf(join(home, "legacy-home", "tasks", "linked-id", "log")), "linked-id");
check("a linked path to a missing log is not one", idOf(join(home, "legacy-home", "tasks", "missing-id", "log")), null);

const unplugged = join(home, "development", "worktrees", "billing", "proj-100-no-log-plugin");
mkdirSync(unplugged, { recursive: true });
writeFileSync(join(unplugged, ".git"), "gitdir: /somewhere/.git/worktrees/proj-100-no-log-plugin\n");
const bare = open(unplugged);
check("with no log plugin, asking for a log makes an empty folder", readdirSync(bare), []);
check("which is still the worktree's log", [claimed(unplugged), open(unplugged)], [slug(unplugged), bare]);
check("and has no pages", logPages(slug(unplugged)), []);
installSessionPlugin("log", { pages: [{ title: "Notes", file: "notes.md", text: "Asked: {request}" }], summary: "" });
const custom = start("20260908-100000-custom-layout", "keep notes");
check("a log plugin's settings decide the first files", readdirSync(custom), ["notes.md"]);
check("and what is in them", read(join(custom, "notes.md")), "# Notes\n\nAsked: keep notes\n");
installSessionPlugin("log", {});

const book = open(physical);
check("asking for one writes a directory", book, dir(slug(physical)));
check("with the task as the book's title", title(slug(physical)), "billing/proj-101-refund-fix");
check(
  "and three pages in order",
  logPages(slug(physical)).map((c) => c.title),
  ["What prompted this", "The goal", "Where it stands"],
);
check("the first of them is what opens", first(slug(physical)), join(book, "prompted.md"));
check("asking twice is the same log", open(physical), book);
check("and the worktree is on record as holding it", claimed(physical), slug(physical));

function refusal(task: string): string {
  try { open(task); return "it opened one"; } catch (e) { return (e as Error).message; }
}

const checkout = join(home, "repos", "axkirillov", "passe");
mkdirSync(join(checkout, ".git"), { recursive: true });
check(
  "a main checkout is not allowed a log",
  refusal(checkout),
  "axkirillov/passe is not a worktree, and a log belongs to a worktree.",
);
const nowhere = join(home, "repos");
check(
  "nor is a directory with no repository at all",
  refusal(nowhere),
  `${name(nowhere)} is not a worktree, and a log belongs to a worktree.`,
);
check("and neither is on record as holding one", [claimed(checkout), claimed(nowhere)], [undefined, undefined]);

const goal = join(book, "goal.md");
save(goal, "# The goal\n\nrewritten by hand");
check("what is saved in a page is what is read back", read(goal), "# The goal\n\nrewritten by hand\n");
check("and opening the log again does not overwrite it", read(goal), "# The goal\n\nrewritten by hand\n");
check("a page the summary does not list is not a page", logPages(slug(physical)).length, 3);

save(summaryPath(slug(physical)), "# billing/proj-101-refund-fix\n\n- [The goal](goal.md)\n  - [Constraints](limits.md)\n");
save(join(book, "limits.md"), "# Constraints\n");
check(
  "the summary decides the order",
  logPages(slug(physical)).map((c) => c.title),
  ["The goal", "Constraints"],
);
check("and one level of nesting comes out of its indentation", logPages(slug(physical))[1].depth, 1);
check("a page the summary lists but nobody wrote is left out", logPages("some-id").length, 0);

const moved = join(home, "development", "worktrees", "billing", "proj-101-second-try");
mkdirSync(moved, { recursive: true });
writeFileSync(join(moved, ".git"), "gitdir: /somewhere/.git/worktrees/proj-101-second-try\n");
claim(moved, slug(physical));
check("a claim carries the log to another worktree", open(moved), book);
check("which is the same directory, not a copy", read(join(open(moved), "goal.md")), "# The goal\n\nrewritten by hand\n");

const roundId = "20260908-105522-each-session-should-get-it-s-own-log-where";
const prompt = "Each session should get it's own log, where it writes\neverything about the task.";
const started = start(roundId, prompt);
check("a task round names its log after the round", started, dir(roundId));
check("with his own words in the first page", read(first(roundId)!)!.includes("Each session should get it's own log"), true);
check("and the first line of them as the book's title", title(roundId), "Each session should get it's own log, where it writes");

const rounded = join(home, "development", "worktrees", "passe", "session-log");
mkdirSync(rounded, { recursive: true });
writeFileSync(join(rounded, ".git"), "gitdir: /somewhere/.git/worktrees/session-log\n");
check("a worktree no round mentions has none of its own", roundFor(rounded), undefined);

ranTask(roundId, join(home, "repos", "worktrees", "passe", "session-log"));
check("a round that names the worktree through a symlink still matches it", roundFor(rounded), roundId);
check("so opening that worktree's log is the round's own", open(rounded), started);
check("with his words still in it", read(first(roundId)!)!.includes("Each session should get it's own log"), true);

const claimless = join(home, "development", "worktrees", "billing", "proj-102-nothing-written");
mkdirSync(claimless, { recursive: true });
ranTask("20260908-110000-a-round-that-wrote-nothing", claimless);
check("a round with no log written is no answer", roundFor(claimless), undefined);

check("a log nobody wrote reads as nothing", read(summaryPath("never-written")), undefined);
check("and has no time on it", touchedAt("never-written"), 0);
check("one that exists does", touchedAt(slug(physical)) > 0, true);
check("and its time is the newest page's", touchedAt(slug(physical)), writtenAt(join(book, "limits.md")));

check("the record lives beside the logs", readFileSync(join(logAtDir(), slug(moved)), "utf8").trim(), slug(physical));

console.log(fails === 0 ? "\nall ok" : `\n${fails} failed`);
process.exit(fails === 0 ? 0 : 1);
