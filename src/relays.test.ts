import { mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "passe-relays-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { installRequests } = await import("./fixture-requests.ts");
installRequests(process.env.RELAY_QUEUE_DIR);

const { answerOf, history: relays } = await import("./request-history.ts");
const { outcomeOf } = (await import("node:module")).createRequire(import.meta.url)("../fixtures/requests/relay/history.ts");
const { slug } = await import("./about.ts");

let fails = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${name}`);
  fails++;
  console.log(`FAIL ${name}\n     got  ${g}\n     want ${w}`);
}


type Round = { sent?: string; accepted?: string; meta?: Record<string, unknown> };

function round(id: string, { sent, accepted, meta }: Round): string {
  const dir = join(home, id);
  mkdirSync(dir, { recursive: true });
  if (sent !== undefined) writeFileSync(join(dir, "sent.md"), sent);
  if (accepted !== undefined) writeFileSync(join(dir, "accepted.md"), accepted);
  if (meta !== undefined) writeFileSync(join(dir, "meta.json"), JSON.stringify({ id, ...meta }, null, 2));
  return dir;
}

function file(task: string, ...ids: string[]) {
  const dir = join(home, "tasks", slug(task));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "task"), task + "\n");
  for (const id of ids) symlinkSync(join(home, id), join(dir, id));
}

function answeredAt(id: string, at: number) {
  utimesSync(join(home, id, "accepted.md"), at / 1000, at / 1000);
}

function afterProse(heading: string): string {
  const prose = "lorem ipsum dolor sit amet ".repeat(115);
  return `Two things happened before this could be written down.\n\n${prose}\n\n${heading}\n\nAnd then the rest of it.\n`;
}

const here = "/Users/nobody/repos/worktrees/passe/read-past-relays";
const elsewhere = "/Users/nobody/repos/worktrees/relay/one-window";

try {
  round("20260901-090000-report", {
    sent: "# The reader costs what it saves\n\nIt does.\n",
    accepted: "Land it.\n",
    meta: { accepted: "2026-09-01T07:05:00.000Z" },
  });
  answeredAt("20260901-090000-report", Date.parse("2026-09-01T07:05:00.000Z"));

  round("20260901-100000-done", { sent: "it is up, and the bundle carries it\n", accepted: "ok\n" });
  answeredAt("20260901-100000-done", Date.parse("2026-09-01T08:01:00.000Z"));

  round("20260901-110000-diff", { sent: "# A diff nobody read\n", meta: { opened: "2026-09-01T09:00:00.000Z" } });

  round("20260901-120000-report", {
    sent: "# The report nobody was shown\n",
    meta: { abandoned: "2026-09-01T10:10:00.000Z", shown: false },
  });

  round("20260901-130000-report", {
    sent: "# Seen and left\n",
    meta: { abandoned: "2026-09-01T11:10:00.000Z", shown: true },
  });

  round("20260901-140000-answer", { sent: afterProse("## same page, two sizes"), accepted: "yes\n" });
  answeredAt("20260901-140000-answer", Date.parse("2026-09-01T12:01:00.000Z"));

  round("20260901-150000-empty", { meta: { opened: "2026-09-01T13:00:00.000Z" } });

  round("20260901-160000-two", { sent: "# One window, two panes\n", accepted: "merged\n" });
  answeredAt("20260901-160000-two", Date.parse("2026-09-01T14:02:00.000Z"));

  round("20260901-170000-kickoff", { sent: "# Never filed\n", accepted: "fine\n" });
  answeredAt("20260901-170000-kickoff", Date.parse("2026-09-01T15:03:00.000Z"));


  const standing = join(home, "trees", "standing");
  const torn = join(home, "trees", "torn");
  mkdirSync(standing, { recursive: true });
  mkdirSync(torn, { recursive: true });
  rmSync(torn, { recursive: true, force: true });

  round("20260831-090000-standing", {
    sent: "# Run it and paste what comes back\n\n```sh\nbin/takeover\n```\n",
    accepted: "# Run it and paste what comes back\n\n```sh\nbin/takeover\n```\n\n````output\nthe window is back\n````\n",
    meta: { cwd: standing },
  });
  answeredAt("20260831-090000-standing", Date.parse("2026-08-31T07:30:00.000Z"));

  round("20260831-100000-marked", {
    sent: "# The defaults are marked\n\n- [x] land it\n",
    accepted: "# The defaults are marked\n\n- [x] land it\n",
    meta: { cwd: torn },
  });
  answeredAt("20260831-100000-marked", Date.parse("2026-08-31T08:30:00.000Z"));

  round("20260831-110000-closing", {
    sent: "# Two ways to close this\n\n- **Tear it down.** Nothing is recorded and it dies here.\n- **Leave it up.** You want it around while the PRs land.\n",
    accepted: "# Two ways to close this\n\n- **Leave it up.** You want it around while the PRs land.\n",
  });
  answeredAt("20260831-110000-closing", Date.parse("2026-08-31T09:30:00.000Z"));

  file(
    here,
    "20260901-090000-report",
    "20260901-100000-done",
    "20260901-110000-diff",
    "20260901-120000-report",
    "20260901-130000-report",
    "20260901-140000-answer",
    "20260901-150000-empty",
  );
  file(elsewhere, "20260901-160000-two");

  symlinkSync(join(home, "20260901-180000-deleted"), join(home, "tasks", slug(here), "20260901-180000-deleted"));

  mkdirSync(join(home, "queue"), { recursive: true });
  writeFileSync(join(home, "window.json"), "{}\n");
  writeFileSync(join(home, "closed"), "\n");


  const all = relays();
  check("one row per round directory, and nothing else in ~/.relay is one", all.length, 12);
  check(
    "newest first",
    all.map((r) => r.id),
    [
      "20260901-170000-kickoff",
      "20260901-160000-two",
      "20260901-150000-empty",
      "20260901-140000-answer",
      "20260901-130000-report",
      "20260901-120000-report",
      "20260901-110000-diff",
      "20260901-100000-done",
      "20260901-090000-report",
      "20260831-110000-closing",
      "20260831-100000-marked",
      "20260831-090000-standing",
    ],
  );
  check("a dangling ledger entry is not a row", all.find((r) => r.id === "20260901-180000-deleted"), undefined);

  const one = all.find((r) => r.id === "20260901-090000-report")!;
  check("the document's own heading is the title", one.title, "The reader costs what it saves");
  check("the round's directory is what a row is drawn from", one.dir, join(home, "20260901-090000-report"));
  check("the task, the way the human names it", one.task, "passe/read-past-relays");
  check("and the worktree the ledger spells", one.taskPath, here);
  check("when it went up, off the stamp and no file at all", one.openedAt, new Date(2026, 8, 1, 9, 0, 0).getTime());
  check("and when the answer came back", one.answeredAt, Date.parse("2026-09-01T07:05:00.000Z"));
  check("an answered round is not unseen", one.unseen, undefined);


  const done = all.find((r) => r.id === "20260901-100000-done")!;
  check("no heading, no title", done.title, undefined);
  check("and the document's name is the fallback", done.document, "done");

  const deep = all.find((r) => r.id === "20260901-140000-answer")!;
  check("a heading 3 KB in is still found", deep.title, "same page, two sizes");

  const empty = all.find((r) => r.id === "20260901-150000-empty")!;
  check("no sent.md at all is a row with no title", [empty.title, empty.document], [undefined, "empty"]);


  const quiet = all.find((r) => r.id === "20260901-110000-diff")!;
  check("nothing came back", [quiet.answeredAt, quiet.unseen], [undefined, undefined]);

  const never = all.find((r) => r.id === "20260901-120000-report")!;
  check("abandoned before it ever reached the screen", [never.answeredAt, never.unseen], [undefined, true]);

  const walked = all.find((r) => r.id === "20260901-130000-report")!;
  check("shown and abandoned is not the same news", [walked.answeredAt, walked.unseen], [undefined, undefined]);


  const two = all.find((r) => r.id === "20260901-160000-two")!;
  check("a round of another task carries that task", [two.task, two.taskPath], ["relay/one-window", elsewhere]);

  const orphan = all.find((r) => r.id === "20260901-170000-kickoff")!;
  check("a round the ledger never filed is a row with no task", [orphan.task, orphan.taskPath], [undefined, undefined]);


  check(
    "his answer is the line he wrote that the document did not",
    answerOf("20260901-090000-report"),
    { said: "Land it." },
  );
  check("a round nobody answered has nothing to say", answerOf("20260901-110000-diff"), {});
  check("and neither has one that kept no document at all", answerOf("20260901-150000-empty"), {});

  check("no meta.json is a row with an answer and no tree", answerOf("20260901-100000-done"), { said: "ok" });

  check(
    "the fence a run's output comes back under is not the answer",
    answerOf("20260831-090000-standing"),
    { said: "the window is back", cwd: standing },
  );

  check(
    "accepted as sent, in a tree that has been torn down since",
    answerOf("20260831-100000-marked"),
    { unchanged: true, cwd: torn, gone: true },
  );

  check("a round answered by striking an option out says nothing", answerOf("20260831-110000-closing"), {});
  check("and a round that is not there does not throw", answerOf("20260901-180000-deleted"), {});


  round("20260901-110000-diff", { sent: "# A diff, redrafted\n" });
  utimesSync(join(home, "20260901-110000-diff", "sent.md"), Date.now() / 1000 + 60, Date.now() / 1000 + 60);
  check(
    "a document that changed is read again",
    relays().find((r) => r.id === "20260901-110000-diff")?.title,
    "A diff, redrafted",
  );

  writeFileSync(join(home, "20260901-110000-diff", "accepted.md"), "at last\n");
  answeredAt("20260901-110000-diff", Date.parse("2026-09-01T16:00:00.000Z"));
  check(
    "and an answer that arrived ends the silence",
    relays().find((r) => r.id === "20260901-110000-diff")?.answeredAt,
    Date.parse("2026-09-01T16:00:00.000Z"),
  );
  check("and is read again, although the round was answered with nothing before", answerOf("20260901-110000-diff"), { said: "at last" });

  rmSync(standing, { recursive: true, force: true });
  check(
    "a tree torn down after the answer was read is gone on the next read",
    answerOf("20260831-090000-standing"),
    { said: "the window is back", cwd: standing, gone: true },
  );

  check("a round with no meta is still open", outcomeOf("20261124-090000-nothing-yet"), { kind: "open" });
  round("20261124-090100-waiting", { sent: "q\n", meta: {} });
  check("a round with meta but no verdict is open", outcomeOf("20261124-090100-waiting"), { kind: "open" });
  round("20261124-090200-closed", { sent: "q\n", meta: { abandoned: "2026-11-24T09:03:00.000Z" } });
  check("a round closed without a reply is closed", outcomeOf("20261124-090200-closed"), { kind: "closed" });
  const same = round("20261124-090300-same", { sent: "q\n", accepted: "q\n", meta: { accepted: "2026-11-24T09:04:00.000Z" } });
  check("a round accepted unchanged is answered with no patch", outcomeOf("20261124-090300-same"), { kind: "answered", dir: same });
  const edited = round("20261124-090400-edited", { sent: "q\n", accepted: "q\nyes\n", meta: { accepted: "2026-11-24T09:05:00.000Z" } });
  writeFileSync(join(edited, "diff.patch"), "+yes\n");
  check("a round answered with edits carries its patch", outcomeOf("20261124-090400-edited"), { kind: "answered", dir: edited, patch: "+yes\n" });

  console.log(fails === 0 ? "all ok" : `${fails} failed`);
} finally {
  rmSync(home, { recursive: true, force: true });
}

process.exit(fails === 0 ? 0 : 1);
