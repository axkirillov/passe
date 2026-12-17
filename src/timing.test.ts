import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "passe-timing-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");

const { capped, filedAs, inHours, plainTiming, queue, timing } = await import("./timing.ts");
const { slug } = await import("./about.ts");
const { stamp } = await import("./torn.ts");
const { projectsDir } = await import("../plugins/claude/paths.ts");
const { roundDir } = await import("./paths.ts");
const { relayHome, tasksDir } = await import("@axkirillov/relay-contract/paths");

let fails = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${name}`);
  fails++;
  console.log(`FAIL ${name}\n     got  ${g}\n     want ${w}`);
}

const minute = 60_000;
const hour = 3_600_000;

function ms(month: number, day: number, hour: number, minute: number, second = 0): number {
  return new Date(2026, month - 1, day, hour, minute, second).getTime();
}

function two(n: number): string {
  return String(n).padStart(2, "0");
}

function iso(at: number): string {
  return new Date(at).toISOString();
}

function id(at: number, words: string): string {
  const when = new Date(at);
  return `${when.getFullYear()}${two(when.getMonth() + 1)}${two(when.getDate())}-${two(when.getHours())}${two(when.getMinutes())}${two(when.getSeconds())}-${words}`;
}

const births = new Map<string, number>();
const birth = (file: string) => births.get(file);

function born(file: string, text: string, at: number): void {
  writeFileSync(file, text);
  const when = new Date(at);
  utimesSync(file, when, when);
  births.set(file, at);
}

function filed(task: string, round: string) {
  const dir = join(tasksDir(), slug(task));
  mkdirSync(dir, { recursive: true });
  symlinkSync(join(relayHome(), round), join(dir, round));
}

type Document = {
  task?: string;
  words: string;
  opened: number;
  accepted?: number;
  abandoned?: number;
  touched?: number;
  drafted?: number;
  named?: number;
  written?: number;
};

function document(doc: Document): string {
  const round = id(doc.named ?? doc.opened, doc.words);
  const dir = join(relayHome(), round);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "meta.json");
  writeFileSync(
    file,
    JSON.stringify(
      {
        id: round,
        cwd: doc.task ?? relayHome(),
        opened: iso(doc.opened),
        ...(doc.drafted === undefined ? {} : { drafted: iso(doc.drafted) }),
        ...(doc.accepted === undefined ? {} : { accepted: iso(doc.accepted) }),
        ...(doc.abandoned === undefined ? {} : { abandoned: iso(doc.abandoned) }),
      },
      null,
      2,
    ) + "\n",
  );
  if (doc.touched !== undefined) {
    const draft = join(dir, "draft.md");
    born(draft, "a draft\n", doc.touched);
    if (doc.drafted !== undefined) utimesSync(draft, new Date(doc.drafted), new Date(doc.drafted));
  }
  if (doc.written !== undefined) utimesSync(file, new Date(doc.written), new Date(doc.written));
  if (doc.task !== undefined) filed(doc.task, round);
  return round;
}

function bare(task: string, words: string, opened: number): string {
  const round = id(opened, words);
  mkdirSync(join(relayHome(), round), { recursive: true });
  filed(task, round);
  return round;
}

function handed(words: string, at: number, session: string, ready: number, worktree?: string): string {
  const round = id(at, words);
  const dir = roundDir(round);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "meta.json"),
    JSON.stringify({ id: round, source: "passe", accepted: iso(at) }, null, 2) + "\n",
  );
  born(join(dir, "session"), `${session}\n`, ready);
  if (worktree !== undefined) writeFileSync(join(dir, "worktree"), `${worktree}\n`);
  return round;
}

function tree(repo: string, name: string): string {
  return join(home, "repos", "worktrees", repo, name);
}

function row(text: string, label: string): string {
  return (text.split("\n").find((one) => one.includes(label)) ?? "").trim();
}

function documents(text: string): string[] {
  return text
    .split("\n")
    .filter((one) => /^ {4}\d{8}-\d{6}-/.test(one))
    .map((one) => one.trim().split(/\s+/)[0]);
}

{
  check("a working day inside hours is the whole of it", inHours(ms(6, 10, 9, 0), ms(6, 10, 17, 0)), 8 * hour);
  check("a day is clipped to 08:00 and 19:00 at both ends", inHours(ms(6, 10, 6, 0), ms(6, 10, 22, 0)), 11 * hour);
  check("an evening after seven counts nothing", inHours(ms(6, 10, 20, 0), ms(6, 10, 23, 0)), 0);
  check("a Saturday counts nothing", inHours(ms(6, 27, 9, 0), ms(6, 27, 17, 0)), 0);
  check("a weekend between two working days is skipped", inHours(ms(6, 19, 17, 0), ms(6, 22, 9, 0)), 3 * hour);
  check("no span, no hours", inHours(ms(6, 10, 12, 0), ms(6, 10, 12, 0)), 0);
  check("a whole week is five elevens", inHours(ms(6, 8, 0, 0), ms(6, 15, 0, 0)), 55 * hour);
}

{
  const window = [{ start: ms(6, 27, 9, 0), end: ms(6, 27, 12, 0) }];
  const answered = document({ words: "in-line-answered", opened: ms(6, 27, 9, 30), accepted: ms(6, 27, 10, 0) });
  const gaveUp = document({ words: "in-line-abandoned", opened: ms(6, 27, 10, 15), abandoned: ms(6, 27, 10, 45) });
  const waiting = document({ words: "in-line-still-open", opened: ms(6, 27, 9, 45) });
  const later = document({
    words: "named-after-the-window",
    named: ms(6, 27, 13, 0),
    opened: ms(6, 27, 9, 50),
    accepted: ms(6, 27, 10, 10),
  });
  const untouched = document({
    words: "written-before-the-window",
    opened: ms(6, 27, 10, 30),
    accepted: ms(6, 27, 11, 0),
    written: ms(6, 1, 12, 0),
  });
  const unreadable = id(ms(6, 27, 11, 30), "meta-nothing-can-read");
  mkdirSync(join(relayHome(), unreadable), { recursive: true });
  writeFileSync(join(relayHome(), unreadable, "meta.json"), "not json\n");

  check("no windows, nothing read", queue([]), []);
  const queued = queue(window).sort((a, b) => a.id.localeCompare(b.id));
  check(
    "the queue is what overlaps the window, each ending where it was answered or abandoned",
    queued,
    [
      { id: answered, opened: ms(6, 27, 9, 30), end: ms(6, 27, 10, 0) },
      { id: gaveUp, opened: ms(6, 27, 10, 15), end: ms(6, 27, 10, 45) },
    ],
  );
  check("a document that has neither been answered nor abandoned is not in the queue", queued.some((span) => span.id === waiting), false);
  check("a document named after the window closed is pruned without reading its meta", queued.some((span) => span.id === later), false);
  check("so is one whose meta.json was last written before the window opened", queued.some((span) => span.id === untouched), false);
  check("a meta.json nothing can read is not in the queue either", queued.some((span) => span.id === unreadable), false);
}

{
  const task = tree("kappa", "never-relayed");
  const now = ms(6, 26, 12, 0);
  const got = timing(() => now, task, birth);

  check("with no ledger and no ~/.task/rounds at all, a task has no documents to place", got.rounds, []);
  check("and no head, rather than one dated to nothing", got.head, undefined);
  check("the clock it was asked with is the only time it has", [got.from, got.to, got.span], [now, now, 0]);
  const text = plainTiming(got, now);
  check(
    "the text says as much and stops",
    text.includes("no documents in relay's ledger for this task, so there are no hours to place."),
    true,
  );
  check("with no table under it", documents(text), []);
}

{
  const task = tree("alpha", "solo");
  const head = handed("start-the-alpha-task", ms(6, 10, 8, 30), "solo", ms(6, 10, 8, 32));
  document({
    task,
    words: "alpha-one",
    opened: ms(6, 10, 9, 0),
    touched: ms(6, 10, 9, 5),
    drafted: ms(6, 10, 9, 19),
    accepted: ms(6, 10, 9, 20),
  });
  const now = ms(6, 10, 10, 30);
  const got = timing(() => now, task, birth);

  check("one document, answered", [got.rounds.length, got.answered, got.gaveUp, got.open, got.guessed], [1, 1, 0, 0, 0]);
  check("first touch is the draft.md's birthtime, not relay's last write to it", got.rounds[0].touched, ms(6, 10, 9, 5));
  check("the wait runs from opened to answered", got.waited, 20 * minute);
  check(
    "with nothing else in the queue, the wait is yours alone until you touch the draft, and typing after",
    [got.behind, got.alone, got.typing],
    [0, 5 * minute, 15 * minute],
  );
  check("all of it inside working hours", got.offHours, 0);
  check(
    "the head is the ⌘N that accepted this task",
    [got.head?.round, got.head?.accepted, got.head?.ready],
    [head, ms(6, 10, 8, 30), ms(6, 10, 8, 32)],
  );
  check(
    "so the span runs from there to the last answer while the tree still stands",
    [got.ended, got.from, got.to, got.span],
    [undefined, ms(6, 10, 8, 30), ms(6, 10, 9, 20), 50 * minute],
  );
  check("and the agent's turn is the span less the wait", got.agent, 30 * minute);

  const text = plainTiming(got, now);
  check("the title is the task the way the human says it", text.split("\n")[0], "PASSE TIME — alpha/solo");
  check("the head block names the round that started it", row(text, "accepted (⌘N)"), `accepted (⌘N)  08:30:00, 2h ago — ${head}`);
  check("and when that round had a worktree ready", row(text, "ready"), "ready          08:32:00, 2m later");
  check(
    "with no mark, the end of the span is said to be a guess",
    row(text, "torn down"),
    "torn down      unknown — no mark, so the span runs to the last document",
  );
  check("with every document drafted there is no unplaced line under the wait at all", row(text, "unplaced"), "");

  stamp(task, ms(6, 10, 10, 0));
  const ended = timing(() => now, task, birth);
  check("a teardown mark ends the span", [ended.ended, ended.to, ended.span], [ms(6, 10, 10, 0), ms(6, 10, 10, 0), 90 * minute]);
  check("the wait is unchanged and the agent's turn absorbs the rest", [ended.waited, ended.agent], [20 * minute, 70 * minute]);
  const marked = plainTiming(ended, now);
  check("and the head block reads the mark back", row(marked, "torn down"), "torn down      10:00:00, 30m ago");
  check("under a span that is now an hour and a half", row(marked, "span"), "span           1h");
}

{
  const task = tree("beta", "behind-one");
  handed("start-the-beta-task", ms(6, 11, 9, 0), "behind-one", ms(6, 11, 9, 2));
  document({ words: "another-task-answering", opened: ms(6, 11, 10, 0), accepted: ms(6, 11, 11, 0) });
  document({
    task,
    words: "beta-one",
    opened: ms(6, 11, 10, 10),
    touched: ms(6, 11, 10, 40),
    accepted: ms(6, 11, 11, 30),
  });
  const got = timing(() => ms(6, 11, 12, 0), task, birth);

  check("the earlier document belongs to another task, so this one is alone in the ledger", got.rounds.length, 1);
  check(
    "a wait spent entirely behind an earlier document is none of it yours alone",
    [got.waited, got.behind, got.alone, got.typing],
    [80 * minute, 30 * minute, 0, 50 * minute],
  );
  check("the ⌘N an hour before the first document makes the span longer than the wait", [got.span, got.waited], [150 * minute, 80 * minute]);
  check(
    "and the share is of the wait, not of the span",
    row(plainTiming(got, ms(6, 11, 12, 0)), "queued behind others"),
    "queued behind others            30m   38% of the wait",
  );
}

{
  const task = tree("gamma", "behind-three");
  document({ words: "three-one", opened: ms(6, 12, 9, 0), accepted: ms(6, 12, 9, 40) });
  document({ words: "three-two", opened: ms(6, 12, 9, 10), accepted: ms(6, 12, 10, 0) });
  document({ words: "three-three", opened: ms(6, 12, 9, 20), accepted: ms(6, 12, 9, 30) });
  document({ words: "opened-after-this-one", opened: ms(6, 12, 9, 35), accepted: ms(6, 12, 10, 20) });
  document({
    task,
    words: "gamma-one",
    opened: ms(6, 12, 9, 30),
    touched: ms(6, 12, 10, 30),
    accepted: ms(6, 12, 10, 45),
  });
  const got = timing(() => ms(6, 12, 11, 0), task, birth);

  check("three overlapping documents in front are one stretch of the wait, not three", got.behind, 30 * minute);
  check("a document that opened after this one is not in front of it", got.alone, 30 * minute);
  check("the rest of the wait is typing", [got.waited, got.typing], [75 * minute, 15 * minute]);
}

{
  const task = tree("delta", "no-draft");
  document({ task, words: "delta-one", opened: ms(6, 15, 14, 0), accepted: ms(6, 15, 14, 30) });
  const got = timing(() => ms(6, 15, 15, 0), task, birth);

  check("a document with no draft.md has no first touch to read", got.rounds[0].touched, undefined);
  check(
    "so none of its wait is placed — not behind the queue, not yours alone, not typing",
    [got.waited, got.behind, got.alone, got.typing, got.unplaced],
    [30 * minute, 0, 0, 0, 30 * minute],
  );
  check("and it is counted as a guess", got.guessed, 1);
  check(
    "the count carries the caveat rather than the table",
    row(plainTiming(got, ms(6, 15, 15, 0)), "1 document:"),
    "1 document: 1 answered, 0 abandoned, 0 still waiting; 1 with no draft.md, so their wait is unplaced",
  );
}

{
  const task = tree("epsilon", "dangling");
  const gone = document({ task, words: "epsilon-gone", opened: ms(6, 16, 8, 0), abandoned: ms(6, 16, 8, 20) });
  const open = document({ task, words: "epsilon-open", opened: ms(6, 16, 9, 0) });
  const done = document({
    task,
    words: "epsilon-done",
    opened: ms(6, 16, 9, 10),
    touched: ms(6, 16, 9, 40),
    accepted: ms(6, 16, 10, 0),
  });
  const got = timing(() => ms(6, 16, 11, 0), task, birth);

  check("the ledger's three documents, oldest first", got.rounds.map((round) => round.id), [gone, open, done]);
  check("one answered, one abandoned, one still waiting", [got.answered, got.gaveUp, got.open, got.guessed], [1, 1, 1, 0]);
  check(
    "a document still waiting does not occupy the queue in front of the next one",
    [got.behind, got.alone, got.typing],
    [0, 30 * minute, 20 * minute],
  );
  check("a document you never answered counts no wait", [got.rounds[0].waited, got.rounds[1].waited], [0, 0]);
  check(
    "the span runs from the first document to the last answer",
    [got.from, got.to, got.span, got.waited],
    [ms(6, 16, 8, 0), ms(6, 16, 10, 0), 2 * hour, 50 * minute],
  );
  const text = plainTiming(got, ms(6, 16, 11, 0));
  check("the table says how many it is showing", row(text, "DOCUMENTS"), "DOCUMENTS — all 1, longest wait first");
  check("and only answered documents are in it", documents(text), [done]);
}

{
  const task = tree("zeta", "overnight");
  handed("start-the-zeta-task", ms(6, 17, 15, 0), "overnight", ms(6, 17, 15, 5));
  document({
    task,
    words: "zeta-one",
    opened: ms(6, 17, 17, 0),
    touched: ms(6, 18, 9, 0),
    accepted: ms(6, 18, 10, 0),
  });
  const got = timing(() => ms(6, 18, 11, 0), task, birth);

  check("a wait over a night is seventeen hours long", got.waited, 17 * hour);
  check("of which only Wednesday evening and Thursday morning are working hours", got.offHours, 13 * hour);
  check("the night is not a bucket of its own — the wait is still alone, then typing", [got.behind, got.alone, got.typing], [0, 16 * hour, 1 * hour]);
  check("the span starts at the ⌘N, so the two hours before the document are the agent's turn", [got.span, got.agent], [19 * hour, 2 * hour]);
  check(
    "the off-hours line says it is the same wait cut again",
    row(plainTiming(got, ms(6, 18, 11, 0)), "outside Mon–Fri"),
    "outside Mon–Fri 08:00–19:00     13h   76% of the wait — the same wait cut again, not another bucket",
  );
}

{
  const near = tree("eta", "reused-name");
  const far = tree("theta", "reused-name");
  const older = handed("an-older-task-of-the-same-name", ms(6, 19, 9, 0), "reused-name", ms(6, 19, 9, 1));
  const nearest = handed("the-task-this-document-belongs-to", ms(6, 22, 8, 30), "reused-name", ms(6, 22, 8, 31));
  handed("a-later-task-of-the-same-name", ms(6, 22, 12, 0), "reused-name", ms(6, 22, 12, 1));
  document({ task: far, words: "theta-one", opened: ms(6, 19, 10, 0), touched: ms(6, 19, 10, 5), accepted: ms(6, 19, 10, 20) });
  document({ task: near, words: "eta-one", opened: ms(6, 22, 9, 0), touched: ms(6, 22, 9, 10), accepted: ms(6, 22, 9, 30) });
  const mine = timing(() => ms(6, 22, 10, 0), near, birth);
  const theirs = timing(() => ms(6, 22, 10, 0), far, birth);

  check("the ⌘N nearest before the first document is the one that started the task", mine.head?.round, nearest);
  check("a worktree of the same name is joined to its own, older entry", theirs.head?.round, older);
  check("so each span starts where its own ⌘N was accepted", [mine.from, theirs.from], [ms(6, 22, 8, 30), ms(6, 19, 9, 0)]);
  check("and the worktree was ready a minute after the hand-over", mine.head?.ready, ms(6, 22, 8, 31));
}

{
  const near = tree("kappa", "written-down");
  const far = tree("lambda", "written-down");
  const own = handed("the-task-this-worktree-is", ms(6, 25, 9, 0), "written-down", ms(6, 25, 9, 1), near);
  const nearer = handed("another-worktree-of-the-same-name", ms(6, 25, 10, 0), "written-down", ms(6, 25, 10, 1), far);
  document({ task: near, words: "kappa-one", opened: ms(6, 25, 11, 0), touched: ms(6, 25, 11, 5), accepted: ms(6, 25, 11, 20) });
  const got = timing(() => ms(6, 25, 12, 0), near, birth);
  const theirs = timing(() => ms(6, 25, 12, 0), far, birth);

  check(
    "a round that wrote the worktree's path down is joined by the path, so a nearer ⌘N of the same name loses",
    [got.head?.round, theirs.head?.round],
    [own, nearer],
  );
  check("and the span starts at its own ⌘N, an hour before the one the name would have picked", got.from, ms(6, 25, 9, 0));
}

{
  const task = tree("mu", "path-says-no");
  handed("a-round-of-a-worktree-somewhere-else", ms(6, 26, 9, 0), "path-says-no", ms(6, 26, 9, 1), tree("nu", "path-says-no"));
  document({ task, words: "mu-one", opened: ms(6, 26, 11, 0), touched: ms(6, 26, 11, 5), accepted: ms(6, 26, 11, 20) });
  const got = timing(() => ms(6, 26, 12, 0), task, birth);

  check("a written-down path that is not this worktree's is a refusal, not a fall back to the name", got.head, undefined);
  check("so the span starts at the first document, two hours after that ⌘N", got.from, ms(6, 26, 11, 0));
}

{
  const task = tree("iota", "no-head");
  document({ task, words: "iota-one", opened: ms(6, 23, 9, 0), touched: ms(6, 23, 9, 5), accepted: ms(6, 23, 9, 15) });
  const got = timing(() => ms(6, 23, 10, 0), task, birth);

  check("with no ⌘N naming this worktree the head is absent, not zero", got.head, undefined);
  check("so the span starts at the first document instead", [got.from, got.to, got.span], [ms(6, 23, 9, 0), ms(6, 23, 9, 15), 15 * minute]);
  const text = plainTiming(got, ms(6, 23, 10, 0));
  check(
    "and the head block says so rather than dating the task to 1970",
    row(text, "accepted (⌘N)"),
    "accepted (⌘N)  unknown — no ~/.task round names this worktree, so the span starts at its first document",
  );
  check("with nothing to report as ready", row(text, "ready"), "ready          unknown");
}

{
  const task = tree("lambda", "no-meta");
  bare(task, "lambda-bare", ms(6, 25, 14, 0));
  const got = timing(() => ms(6, 25, 15, 0), task, birth);

  check("a document relay wrote no meta for is dated by the name it carries", got.rounds[0].opened, ms(6, 25, 14, 0));
  check(
    "and reads as still waiting rather than answered at the epoch",
    [got.rounds[0].answered, got.rounds[0].waited, got.open],
    [undefined, 0, 1],
  );
  check("so the span is a single point, not fifty-six years", [got.from, got.to, got.span], [ms(6, 25, 14, 0), ms(6, 25, 14, 0), 0]);
}

{
  const task = tree("mu", "many");
  const made: string[] = [];
  for (let k = 0; k < capped + 2; k++) {
    const opened = ms(6, 24, 8, 0) + k * 30 * minute;
    made.push(document({ task, words: `doc-${two(k)}`, opened, accepted: opened + (k + 1) * minute }));
  }
  const got = timing(() => ms(6, 24, 19, 0), task, birth);
  const text = plainTiming(got, ms(6, 24, 19, 0));

  check("the whole ledger is counted", [got.rounds.length, got.answered], [made.length, made.length]);
  check("the table shows the longest waits and says how many it is leaving out", row(text, "DOCUMENTS"), `DOCUMENTS — the 20 longest waits of ${made.length}, longest first`);
  check("that many rows and no more", documents(text).length, 20);
  check("longest wait first", documents(text).slice(0, 3), made.slice(-3).reverse());
  check(
    "and the rest are one line between them",
    row(text, `and ${made.length - capped} more`),
    `and ${made.length - capped} more, 3m between them`,
  );
}

{
  const task = tree("nu", "no-draft-in-line");
  document({ words: "another-task-in-front", opened: ms(6, 29, 18, 0), accepted: ms(6, 29, 20, 0) });
  document({ task, words: "nu-one", opened: ms(6, 29, 18, 30), accepted: ms(6, 29, 21, 30) });
  const got = timing(() => ms(6, 29, 22, 0), task, birth);

  check("a document with no draft.md still counts the whole of its wait", [got.waited, got.guessed], [3 * hour, 1]);
  check(
    "and an earlier document in front of it places none of that wait",
    [got.behind, got.alone, got.typing, got.unplaced],
    [0, 0, 0, 3 * hour],
  );
  check("the working day still cuts the same wait", got.offHours, 150 * minute);
  check(
    "the line under the wait says nothing places these hours",
    row(plainTiming(got, ms(6, 29, 22, 0)), "unplaced"),
    "unplaced                         3h  100% of the wait — 1 document saved no draft, so nothing says where these hours went",
  );
}

{
  const task = tree("xi", "mixed");
  document({ task, words: "xi-drafted", opened: ms(6, 30, 9, 0), touched: ms(6, 30, 9, 20), accepted: ms(6, 30, 9, 50) });
  document({ task, words: "xi-no-draft", opened: ms(6, 30, 10, 0), accepted: ms(6, 30, 11, 0) });
  document({ task, words: "xi-no-draft-again", opened: ms(6, 30, 11, 10), accepted: ms(6, 30, 12, 10) });
  const got = timing(() => ms(6, 30, 13, 0), task, birth);

  check(
    "a drafted document is placed and its two neighbours are not",
    [got.waited, got.behind, got.alone, got.typing, got.unplaced],
    [170 * minute, 0, 20 * minute, 30 * minute, 120 * minute],
  );
  check("so every minute of the wait is in exactly one bucket", got.behind + got.alone + got.typing + got.unplaced, got.waited);
  check(
    "and the caveat counts both of them",
    row(plainTiming(got, ms(6, 30, 13, 0)), "unplaced"),
    "unplaced                         2h   71% of the wait — 2 documents saved no draft, so nothing says where these hours went",
  );
}

{
  const task = tree("omicron", "behind-and-unplaced");
  document({ words: "another-task-in-front-of-both", opened: ms(7, 1, 9, 0), accepted: ms(7, 1, 9, 40) });
  const drafted = document({
    task,
    words: "omicron-drafted",
    opened: ms(7, 1, 9, 10),
    touched: ms(7, 1, 9, 45),
    accepted: ms(7, 1, 9, 57),
  });
  const guessed = document({ task, words: "omicron-no-draft", opened: ms(7, 1, 9, 20), accepted: ms(7, 1, 9, 50) });
  const got = timing(() => ms(7, 1, 10, 0), task, birth);
  const text = plainTiming(got, ms(7, 1, 10, 0));

  check("the drafted round and the one with no draft, oldest first", got.rounds.map((round) => round.id), [drafted, guessed]);
  check(
    "a drafted round behind an earlier document from another task keeps that stretch as behind",
    [got.rounds[0].waited, got.rounds[0].behind, got.rounds[0].alone, got.rounds[0].typing, got.rounds[0].unplaced],
    [47 * minute, 30 * minute, 5 * minute, 12 * minute, 0],
  );
  check(
    "and a round with no draft over the same stretch, behind the same document, places none of it",
    [got.rounds[1].waited, got.rounds[1].behind, got.rounds[1].alone, got.rounds[1].typing, got.rounds[1].unplaced],
    [30 * minute, 0, 0, 0, 30 * minute],
  );
  check(
    "so the task has a wait that is part behind others and part unplaced, and every minute is in one bucket",
    [got.behind, got.alone, got.typing, got.unplaced, got.behind + got.alone + got.typing + got.unplaced],
    [30 * minute, 5 * minute, 12 * minute, 30 * minute, got.across],
  );
  check(
    "the two documents waited over the same half hour, so added up they are longer than the stretch that passed",
    [got.across, got.waited, got.span],
    [77 * minute, 47 * minute, 47 * minute],
  );
  check(
    "and the line says which of the two it is showing",
    row(text, "waiting on you"),
    "waiting on you                    47m  100% of the span — 1h added up over the documents, which overlap, and that sum is what the buckets below cut",
  );
  check(
    "the agent's turn is what is left of the stretch, not of the sum, so it can never go negative",
    got.agent,
    0,
  );
  check("the table's headings sit over the three columns", row(text, "waited"), "round                               waited  behind  typing");
  check(
    "a drafted round's row reads its own three numbers, not each other's",
    row(text, drafted),
    "20260701-091000-omicron-drafted        47m     30m     12m",
  );
  check(
    "and a round with no draft says so where its behind and typing would be, keeping the wait it really is",
    row(text, guessed),
    "20260701-092000-omicron-no-draft       30m       —       —",
  );
}

{
  const task = tree("rho", "answered-at-once");
  document({ task, words: "rho-drafted", opened: ms(7, 2, 9, 0), touched: ms(7, 2, 9, 10), accepted: ms(7, 2, 9, 30) });
  document({ task, words: "rho-at-once", opened: ms(7, 2, 10, 0), accepted: ms(7, 2, 10, 0) });
  const got = timing(() => ms(7, 2, 11, 0), task, birth);
  const text = plainTiming(got, ms(7, 2, 11, 0));

  check("a round answered in the millisecond it opened waited nothing, so nothing is left unplaced", [got.guessed, got.unplaced], [1, 0]);
  check(
    "the line under the wait is still there at zero rather than a caveat with no row to it",
    row(text, "unplaced"),
    "unplaced                         0s    0% of the wait — 1 document saved no draft, so nothing says where these hours went",
  );
  check(
    "and it counts the documents that saved no draft, the same population the count line names",
    row(text, "2 documents:"),
    "2 documents: 2 answered, 0 abandoned, 0 still waiting; 1 with no draft.md, so their wait is unplaced",
  );
}

{
  const task = tree("tau", "named-late");
  document({
    words: "in-front-but-named-hours-later",
    named: ms(7, 6, 11, 0),
    opened: ms(7, 6, 8, 30),
    accepted: ms(7, 6, 9, 30),
  });
  const drafted = document({
    task,
    words: "tau-drafted",
    opened: ms(7, 6, 9, 0),
    touched: ms(7, 6, 9, 30),
    accepted: ms(7, 6, 10, 0),
  });
  const guessed = document({ task, words: "tau-no-draft", opened: ms(7, 6, 10, 0), accepted: ms(7, 6, 11, 30) });
  const got = timing(() => ms(7, 6, 12, 0), task, birth);

  check("this task's two documents, the drafted one first", got.rounds.map((round) => round.id), [drafted, guessed]);
  check(
    "a round with no draft still widens the stretch the queue is read over, so a document named hours after it opened is not pruned out of the drafted round's wait",
    [got.rounds[0].behind, got.rounds[0].alone, got.rounds[0].typing],
    [30 * minute, 0, 30 * minute],
  );
  check("and its own wait is unplaced all the same", [got.rounds[1].waited, got.rounds[1].unplaced], [90 * minute, 90 * minute]);
}

{
  const task = tree("xi", "heard");
  const key = task.replace(/[^A-Za-z0-9-]/g, "-");
  mkdirSync(join(projectsDir(), key), { recursive: true });
  const opened = ms(7, 4, 9, 0);
  const said = (at: number, body: Record<string, unknown>) =>
    JSON.stringify({ cwd: task, timestamp: iso(at), ...body });
  writeFileSync(
    join(projectsDir(), key, "aaaaaaaa-0000-0000-0000-000000000000.jsonl"),
    [
      said(ms(7, 4, 9, 20), { type: "user", promptSource: "typed", message: { content: "go" } }),
      said(ms(7, 4, 9, 21), { type: "assistant", message: { content: [{ type: "text", text: "on it" }] } }),
      said(ms(7, 4, 9, 24), { type: "assistant", message: { content: [{ type: "text", text: "done" }] } }),
      said(ms(7, 4, 9, 50), { type: "user", promptSource: "typed", message: { content: "again" } }),
      said(ms(7, 4, 9, 52), { type: "assistant", message: { content: [{ type: "text", text: "yes" }] } }),
      said(ms(7, 4, 10, 30), { type: "user", promptSource: "system", message: { content: "<task-notification>x</task-notification>" } }),
      said(ms(7, 4, 10, 33), { type: "assistant", message: { content: [{ type: "text", text: "picked it up" }] } }),
      said(ms(7, 4, 10, 47), { type: "assistant", message: { content: [{ type: "text", text: "and again" }] } }),
      JSON.stringify({ cwd: tree("xi", "someone-else"), timestamp: iso(ms(7, 4, 10, 0)), type: "user", promptSource: "typed", message: { content: "not this task" } }),
      JSON.stringify({ cwd: tree("xi", "someone-else"), timestamp: iso(ms(7, 4, 10, 20)), type: "assistant", message: { content: [{ type: "text", text: "nor this" }] } }),
    ].join("\n") + "\n",
  );
  document({ task, words: "xi-one", opened, touched: ms(7, 4, 9, 5), accepted: ms(7, 4, 9, 15) });
  document({ task, words: "xi-two", opened: ms(7, 4, 10, 45), touched: ms(7, 4, 10, 46), accepted: ms(7, 4, 10, 50) });
  const got = timing(() => ms(7, 4, 11, 0), task, birth);
  const text = plainTiming(got, ms(7, 4, 11, 0));

  check(
    "three turns: each ends at its own last word rather than running on to the next prompt, a notification opens one like anything else, the tail inside a document's wait is not counted twice, and the worktree next door in the same store not at all",
    [got.span, got.waited, got.agent, got.heard, got.working, got.idle],
    [110 * minute, 20 * minute, 90 * minute, 3, 21 * minute, 69 * minute],
  );
  check(
    "so the turn says how much of it was work instead of saying it cannot tell",
    [row(text, "working"), row(text, "idle")],
    [
      "working                         21m   23% of the turn — 3 turns in the transcripts, each from a prompt to its last word",
      "idle                             1h   77% of the turn — no turn open at all, so nothing was running",
    ],
  );
}

{
  const task = tree("omicron", "unheard");
  document({ task, words: "omicron-alone", opened: ms(7, 5, 9, 0), touched: ms(7, 5, 9, 5), accepted: ms(7, 5, 9, 15) });
  const got = timing(() => ms(7, 5, 10, 0), task, birth);

  check("a task with no transcript at all hears nothing", [got.heard, got.working], [0, 0]);
  check(
    "and says so, rather than printing none of it as work",
    row(plainTiming(got, ms(7, 5, 10, 0)), "working"),
    "working                           —     — no transcript of this worktree, so nothing says which of the turn was work",
  );
}

{
  const here = realpathSync(home);
  const fake = join(here, "home");
  const place = join(fake, "development", "worktrees");
  mkdirSync(place, { recursive: true });
  mkdirSync(join(fake, "repos"), { recursive: true });
  symlinkSync(place, join(fake, "repos", "worktrees"));
  const named = join(fake, "repos", "worktrees", "sigma", "gone");
  document({ task: named, words: "sigma-one", opened: ms(7, 3, 9, 0), touched: ms(7, 3, 9, 10), accepted: ms(7, 3, 9, 40) });

  const real = process.env.HOME;
  process.env.HOME = fake;
  try {
    check("a task asked for by the name it was filed under answers to it", filedAs(named), named);
    check("a torn-down worktree asked for by the place it really was answers to the name its ledger is under", filedAs(join(place, "sigma", "gone")), named);
    check(
      "so the same documents are read either way rather than an empty ledger under one spelling",
      [
        timing(() => ms(7, 3, 10, 0), filedAs(named), birth).rounds.length,
        timing(() => ms(7, 3, 10, 0), filedAs(join(place, "sigma", "gone")), birth).rounds.length,
      ],
      [1, 1],
    );
    check("a path under neither spelling of the root is left as it is", filedAs(join(here, "not-a-worktree")), join(here, "not-a-worktree"));
    stamp(join(place, "sigma", "gone"), ms(7, 3, 9, 50));
    check(
      "a teardown stamped under the place the worktree really was still ends the span of the task filed under its other name",
      timing(() => ms(7, 3, 10, 0), filedAs(named), birth).ended,
      ms(7, 3, 9, 50),
    );
  } finally {
    process.env.HOME = real;
  }
}

console.log(fails === 0 ? "\nall ok" : `\n${fails} failed`);
process.exit(fails === 0 ? 0 : 1);
