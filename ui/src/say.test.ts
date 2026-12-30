import { ago, clock, nth, rig, tilde, titled } from "./say.ts";

let fails = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${name}`);
  fails++;
  console.log(`FAIL ${name}\n     got  ${g}\n     want ${w}`);
}

check("the first round", nth(1), "1st");
check("the second", nth(2), "2nd");
check("the third", nth(3), "3rd");
check("the fourth", nth(4), "4th");
check("eleventh, not eleven-st", nth(11), "11th");
check("twelfth", nth(12), "12th");
check("thirteenth", nth(13), "13th");
check("but twenty-first is", nth(21), "21st");
check("and a hundred and eleventh is a teen again", nth(111), "111th");
check("a hundred and twenty-first is not", nth(121), "121st");

const now = new Date(2026, 7, 18, 14, 5, 0);
check("today is the time alone", clock(new Date(2026, 7, 18, 13, 27, 0).getTime(), now), "13:27");
check("both halves are padded", clock(new Date(2026, 7, 18, 9, 5, 0).getTime(), now), "09:05");
check("midnight is 00:00, not 24:00", clock(new Date(2026, 7, 18, 0, 0, 0).getTime(), now), "00:00");
check("yesterday carries its date", clock(new Date(2026, 7, 17, 13, 27, 0).getTime(), now), "Aug 17 13:27");
check("so does the same day last month", clock(new Date(2026, 6, 18, 13, 27, 0).getTime(), now), "Jul 18 13:27");
check("and the same day last year", clock(new Date(2025, 7, 18, 13, 27, 0).getTime(), now), "Aug 18 13:27");

const s = 1000;
const m = 60 * s;
const h = 60 * m;
const d = 24 * h;
check("seconds, to the second", ago(45 * s), "45s");
check("a minute is not 60s", ago(m), "1m");
check("under a minute is still seconds", ago(59 * s + 999), "59s");
check("an hour is not 60m", ago(h), "1h");
check("and 59 minutes is", ago(h - s), "59m");
check("a day is not 24h", ago(d), "1d");
check("a whole number of days says only days", ago(2 * d), "2d");
check("and a part of one says both", ago(2 * d + 19 * h), "2d 19h");
check("the far end of the history is still days", ago(184 * d), "184d");
check("now is 0s, not -0s", ago(0), "0s");
check("and a snapshot a moment stale is still 0s", ago(-500), "0s");

check("a path under home wears a tilde", tilde("/Users/anybody/repos/worktrees/x"), "~/repos/worktrees/x");
check("one outside it is left alone", tilde("/opt/homebrew/bin"), "/opt/homebrew/bin");
check("home itself keeps its slash", tilde("/Users/anybody/"), "~/");
check("and /Users alone is nobody's home", tilde("/Users"), "/Users");
check("only the first segment goes", tilde("/Users/a/Users/b/x"), "~/Users/b/x");

check("a model and an effort read as two words", rig("claude-opus-5-5", "xhigh"), "Opus XHigh");
check("the effort the menu spells XHigh keeps its capital", rig("claude-sonnet-5", "xhigh"), "Sonnet XHigh");
check("and Max is the plain one", rig("claude-sonnet-5", "max"), "Sonnet Max");
check("a haiku session is not blank", rig("claude-haiku-4-5-20251001", "max"), "Haiku Max");
check("nor a fable one", rig("claude-fable-5-2", "max"), "Fable Max");
check("an effort from before the list narrowed still reads", rig("claude-opus-5-5", "high"), "Opus High");
check("so does one below that", rig("claude-opus-5-5", "medium"), "Opus Medium");
check("a family name found anywhere in the id is the family", rig("us.anthropic.claude-opus-5-5-v1:0"), "Opus");
check("even with the version in front of it", rig("claude-3-5-sonnet-20241022"), "Sonnet");
check("an id naming no family we know says the id", rig("gpt-9"), "gpt-9");
check("a model alone is the model", rig("claude-opus-5-5"), "Opus");
check("an effort alone is the effort", rig(undefined, "max"), "Max");
check("and a session with neither says nothing", rig(), "");

check("a worktree name reads as a title", titled("tab-bar-overflow-scrollbar"), "Tab bar overflow scrollbar");
check("underscores are gaps too", titled("retry_the_import"), "Retry the import");
check("initialisms keep their capitals", titled("ui-api-cleanup"), "UI API cleanup");
check("a date keeps its hyphens", titled("release-2026-12-30-notes"), "Release 2026-12-30 notes");
check("a name that is already a title stays", titled("Fix the build"), "Fix the build");
check("the ticket the row links to leaves the title", titled("proj-6308-refund-fix", "PROJ-6308"), "Refund fix");
check("another ticket stays", titled("proj-6308-refund-fix", "PROJ-1"), "Proj 6308 refund fix");
check("a name that is only the ticket is the ticket", titled("proj-6308", "PROJ-6308"), "PROJ-6308");
check("a name of gaps alone stays as it is", titled("--"), "--");

console.log(fails === 0 ? "\nall ok" : `\n${fails} failed`);
process.exit(fails === 0 ? 0 : 1);
