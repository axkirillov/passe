import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { installMachineFixture, machineFolders } from "./fixture-machines.ts";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { briefSessionLines, journalLines, sessionLines, sessionsFromCli, type Listed } from "./sessions-cli.ts";
import { clock } from "./line.ts";
import type { JournalLine, SessionRecord } from "./session-record.ts";

let fails = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${name}`);
  fails++;
  console.log(`FAIL ${name}\n     got  ${g}\n     want ${w}`);
}

const now = 10 * 3_600_000;
const rows: Listed[] = [
  { state: "running", repo: "passe", worktree: "router", cwd: "/w/passe/router", at: now - 120_000, task: "t1" },
  { state: "gone", repo: "admin-service", worktree: "design-option-groups", cwd: "/w/admin/design-option-groups", at: now - 600_000, task: "t2" },
  { state: "archived", repo: "relay", worktree: "old", cwd: "/w/relay/old", at: now - 7_200_000, note: "merged and pushed" },
  { state: "closed", worktree: "gone", cwd: "/w/gone" },
];
const titles: Record<string, string> = { t1: "set the router model", t2: "option groups" };

check("each session names its state, repository, worktree, age, path, task and note",
  sessionLines(rows, (task) => titles[task], now),
  [
    "running  passe/router  2m ago", "  cwd   /w/passe/router", "  task  t1  set the router model",
    "gone  admin-service/design-option-groups  10m ago", "  cwd   /w/admin/design-option-groups", "  task  t2  option groups",
    "archived  relay/old  2h ago", "  cwd   /w/relay/old", "  note  merged and pushed",
    "closed  gone", "  cwd   /w/gone",
  ]);

check("the brief list keeps open sessions' notes, drops notes, paths and old ended sessions",
  briefSessionLines([
    ...rows,
    { state: "parked", repo: "passe", worktree: "later", cwd: "/w/passe/later", at: now - 20 * 86_400_000, note: "waits\nfor CI" },
    { state: "archived", repo: "relay", worktree: "ancient", cwd: "/w/relay/ancient", at: now - 20 * 86_400_000 },
  ], (task) => titles[task], now + 2 * 86_400_000),
  [
    "running  passe/router  2d ago  set the router model",
    "gone  admin-service/design-option-groups  2d ago  option groups",
    "parked  passe/later  22d ago",
    "  note  waits for CI",
    "archived  relay/old  2d 2h ago",
    "(2 archived or closed sessions older than 3 days are left out.)",
  ]);

check("the brief list caps recent ended sessions newest first while keeping open ones",
  briefSessionLines([
    { state: "running", repo: "passe", worktree: "live", cwd: "/w/passe/live", at: now - 60_000 },
    { state: "archived", repo: "passe", worktree: "first", cwd: "/w/passe/first", at: now - 3 * 3_600_000 },
    { state: "archived", repo: "passe", worktree: "second", cwd: "/w/passe/second", at: now - 3_600_000 },
    { state: "closed", repo: "passe", worktree: "third", cwd: "/w/passe/third", at: now - 2 * 3_600_000 },
  ], () => undefined, now, 3, 2),
  [
    "running  passe/live  1m ago",
    "archived  passe/second  1h ago",
    "closed  passe/third  2h ago",
    "(1 older archived or closed sessions are left out.)",
  ]);

check("the brief list shortens a long note",
  briefSessionLines([{ state: "parked", worktree: "w", cwd: "/w", note: "x".repeat(400) }], () => undefined, now)[1].length,
  "  note  ".length + 300);

function run(args: string[]): { code: number | string; lines: string[] } {
  const lines: string[] = [];
  try { return { code: sessionsFromCli(args, (line) => lines.push(line), () => rows, now), lines }; }
  catch (e) { return { code: (e as Error).message, lines }; }
}

check("named states narrow the list", run(["closed"]).lines, ["closed  gone", "  cwd   /w/gone"]);
check("a session whose process died is listed as gone", run(["gone"]).lines[0], "gone  admin-service/design-option-groups  10m ago");
check("no state lists them all", run([]).lines.filter((line) => !line.startsWith(" ")).length, 4);
check("--help explains the states and exits 0", [run(["--help"]).code, run(["-h"]).lines[0], run(["--help"]).lines.some((line) => line.startsWith("  closed "))], [0, "usage: passe sessions [running|gone|parked|archived|closed|unconfirmed]...", true]);
check("an unknown state shows the usage", run(["lost"]).code, "usage: passe sessions [running|gone|parked|archived|closed|unconfirmed]...");

const record = (id: string, worktree: string, startedAt: number, more: Partial<SessionRecord> = {}): SessionRecord => ({
  version: 1, id, origin: "launched", agent: "claude", state: "live", since: startedAt, leaving: null, runs: 1, run: { worktree, startedAt }, ...more,
});
const journals: Record<string, JournalLine[]> = {
  "20261124-150312-aaaa": [
    { at: now, from: null, to: "starting", cause: "launched", by: "window" },
    { at: now + 1000, from: "starting", to: "starting", cause: "pane opened", by: "window", detail: { pane: "a:1.1" } },
    { at: now + 2000, from: "live", to: "live", cause: "park", by: "command", refused: "live cannot become parked" },
  ],
};
const kept = [
  record("20261124-150312-bbbb", "/w/a", now + 5, { state: "lost", reason: "reboot", origin: "found", previous: "20261124-150312-aaaa" }),
  record("20261124-150312-aaaa", "/w/a", now, { task: "t1" }),
  record("20261124-150312-cccc", "/w/b", now),
  record("20261124-150312-dddd", "/Users/me/OrbStack/linux/home/me/w/c", now, { run: { worktree: "/Users/me/OrbStack/linux/home/me/w/c", machine: "linux", startedAt: now } }),
];
const taskHome = mkdtempSync(join(tmpdir(), "passe-sessions-cli-"));
process.env.RELAY_QUEUE_DIR = join(taskHome, "queue");
writeFileSync(installMachineFixture(join(taskHome, "task")), JSON.stringify({ machines: { linux: { ...machineFolders, run: ["box"], files: "/Users/me/OrbStack/linux" } } }));
check("the journal lists a worktree's records oldest first, each with every change of state",
  journalLines("/w/a", kept, (id) => journals[id] ?? []),
  [
    "20261124-150312-aaaa  claude  live  launched  task t1",
    `  ${clock(now)}  — → starting  launched  by window`,
    `  ${clock(now + 1000)}  starting → starting  pane opened  by window  {"pane":"a:1.1"}`,
    `  ${clock(now + 2000)}  live → live  park  by command  refused: live cannot become parked`,
    "20261124-150312-bbbb  claude  lost (reboot)  found  after 20261124-150312-aaaa",
  ]);
check("a worktree on a machine is found by its path there",
  journalLines("/home/me/w/c", kept, () => []), ["20261124-150312-dddd  claude  live  launched"]);
check("a worktree without records says so", journalLines("/w/none", kept, () => []), ["passe has no session record for /w/none."]);
check("--journal takes one worktree at most", run(["--journal", "/a", "/b"]).code, "usage: passe sessions --journal [<worktree>]");

rmSync(taskHome, { recursive: true, force: true });
if (fails) process.exit(1);
