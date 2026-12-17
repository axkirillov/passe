import { bounds, dollars, median, parseDay, startOfWeek, summarise, tokenCount } from "./usage-sums.ts";

let fails = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${name}`);
  fails++;
  console.log(`FAIL ${name}\n     got  ${g}\n     want ${w}`);
}

const tokens = (input: number) => ({ input, output: 0, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 });
const at = (d: number) => new Date(2026, 10, d, 12).getTime();
const now = at(11);
const part = (model: string, effort: string, input: number, cost?: number) => ({ agent: "claude" as const, model, effort, tokens: tokens(input), ...(cost === undefined ? {} : { cost }) });
const tasks = [
  { id: "a", title: "A", startedAt: at(1), doneAt: at(2), parts: [part("opus", "high", 100, 1)] },
  { id: "b", title: "B", startedAt: at(3), doneAt: at(10), parts: [part("opus", "high", 300, 3), part("haiku", "low", 50)] },
  { id: "c", title: "C", startedAt: at(4), parts: [part("opus", "high", 1000, 10)] },
  { id: "d", title: "D", startedAt: new Date(2026, 5, 1).getTime(), doneAt: new Date(2026, 5, 2).getTime(), parts: [part("opus", "high", 5, 0.05)] },
];

check("the median of an odd count is the middle", median([5, 1, 3]), 3);
check("the median of an even count is the mean of the middle two", median([1, 2, 3, 10]), 2.5);
check("no values have a median of 0", median([]), 0);

const done30 = summarise(tasks, { kind: "30 days" }, true, now);
check("done only keeps tasks with a done record in the last 30 days, biggest first", done30.tasks.map(t => t.id), ["b", "a"]);
check("a task with an unpriced part keeps the cost it has, and says so", [done30.tasks[0]!.cost, done30.tasks[0]!.unpriced], [3, true]);
check("rows per model and effort count tasks, medians and totals", done30.rigs, [
  { rig: "opus high", tasks: 2, medianTokens: 200, medianCost: 2, totalTokens: 400, totalCost: 4 },
  { rig: "haiku low", tasks: 1, medianTokens: 50, totalTokens: 50 },
]);
check("30 days steps by week", done30.step, "week");
check("weeks run from the first task in range to now", done30.buckets.map(b => [new Date(b.start).getDate(), b.tasks, b.medianTokens]), [[2, 1, 100], [9, 1, 350]]);
check("each week has its median cost per task", done30.buckets.map(b => b.medianCost), [1, 3]);
check("the range has its median tokens and median cost per task", [done30.medianTokens, done30.medianCost], [225, 2]);
const unpriced = summarise([{ id: "u", title: "U", startedAt: at(9), doneAt: at(10), parts: [part("haiku", "low", 40)] }], { kind: "30 days" }, true, now);
check("a range with no priced task has no median cost", [unpriced.medianTokens, "medianCost" in unpriced, unpriced.buckets.some(b => "medianCost" in b)], [40, false, false]);

const started = summarise(tasks, { kind: "30 days" }, false, now);
check("with done only off, every task counts by the day it started", started.tasks.map(t => t.id), ["c", "b", "a"]);

const all = summarise(tasks, { kind: "all" }, true, now);
check("all reaches back to June", all.tasks.map(t => t.id), ["b", "a", "d"]);

const custom = summarise(tasks, { kind: "custom", from: at(2), to: at(9) }, true, now);
check("a custom range includes both days it names", custom.tasks.map(t => t.id), ["a"]);
check("a range of 14 days or less steps by day", [custom.step, custom.buckets.length], ["day", 8]);
check("the custom range ends after its last day", bounds({ kind: "custom", from: at(2), to: at(9) }, now).to, new Date(2026, 10, 10).getTime());

check("a week starts on Monday", new Date(startOfWeek(at(11))).getDay(), 1);
check("nothing in range has no buckets", summarise([], { kind: "all" }, true, now).buckets, []);

check("tokens read short", [tokenCount(950), tokenCount(1500), tokenCount(23_400), tokenCount(4_560_000), tokenCount(2.1e9)], ["950", "1.5k", "23.4k", "4.56M", "2.1B"]);
check("dollars have cents, a tiny cost says so, and no cost says no price", [dollars(1.234), dollars(0.001), dollars(undefined)], ["$1.23", "<$0.01", "no price"]);
check("a day is typed YYYY-MM-DD", parseDay("2026-11-03"), new Date(2026, 10, 3).getTime());
check("an impossible day is refused", [parseDay("2026-02-30"), parseDay("11/03/2026")], [undefined, undefined]);

console.log(fails === 0 ? "\nall ok" : `\n${fails} failed`);
process.exit(fails === 0 ? 0 : 1);
