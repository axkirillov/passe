import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import assert from "node:assert/strict";
import cp from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Session } from "./line.ts";

const home = mkdtempSync(join(tmpdir(), "passe-line-expo-"));
process.env.HOME = home;
process.env.RELAY_QUEUE_DIR = join(home, "queue");
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi", "tmux");
process.env.PASSE_TMUX = join(home, "tmux-fixture");
const originalSync = cp.execFileSync;

try {
  Object.defineProperty(cp, "execFileSync", { value: (command: string) =>
    command === "/bin/ps" ? "100 1 S 00:01 claude -p --session-id expo\n200 1 S 00:01 claude\n"
      : command === process.env.PASSE_TMUX ? "expo:@1.%1\t100\t/\t100\nworker:@2.%2\t200\t/\t100\n" : "" });
  syncBuiltinESMExports();
  const { scan } = await import("./line.ts");
  const { launchedInPane } = await import("./fixture-records.ts");
  const repos = join(home, "development", "repos");
  launchedInPane("expo:@1.%1", repos, "claude", { pid: 100 });
  launchedInPane("worker:@2.%2", repos);
  mkdirSync(join(home, "sessions"));
  for (const [pid, sessionId] of [[100, "expo"], [200, "worker"]] as const) {
    writeFileSync(join(home, "sessions", `${pid}.json`), JSON.stringify({ pid, sessionId, cwd: repos, kind: "interactive", status: "busy", startedAt: 100 }));
  }

  assert.deepEqual(scan().sessions.map((s) => s.sessionId).sort(), ["expo", "worker"]);

  const round = join(home, "task", "tasks", "20261029-141834-proj-106", "round");
  mkdirSync(round, { recursive: true });
  writeFileSync(join(round, "expo.json"), JSON.stringify({ pid: 100, sessionId: "expo", started: 100, cwd: repos }));
  writeFileSync(join(home, "task", "expo-folders"), repos + "\n");
  const line = scan();
  assert.deepEqual(line.sessions.map((s) => s.sessionId), ["worker"]);
  assert.deepEqual(line.gone.map((s) => s.sessionId), []);
  assert.deepEqual(line.expos?.map((s) => [s.sessionId, s.expo]), [["expo", { dir: round, task: "20261029-141834-proj-106", unrouted: false }]]);
  writeFileSync(join(round, "accepted.md"), "# Fix the gate\n\nmore\n");
  const { recordExpoFeedback, saveExpoReason } = await import("./expo.ts");
  const { dueNudges: due, expoIdleBeforeReminder: idleBeforeNudge, nudged } = await import("./idle-nudge.ts");
  const dueNudges = (rows: Session[], nudging: Map<string, { idleSince: number; nudged: boolean }>, now: number) => due(rows, nudging, now, undefined).map((one) => one.session);
  const nudgeMessage = (row: Session) => due([row], new Map([[row.sessionId, { idleSince: 0, nudged: false }]]), idleBeforeNudge, undefined)[0]!.message;
  const idleExpo = () => ({ ...scan().expos![0], bucket: "idle" as const, status: "idle" as const });
  const nudging = new Map();
  saveExpoReason(round, "Already shipped.");
  assert.deepEqual(dueNudges([idleExpo()], nudging, 0), []);
  assert.deepEqual(dueNudges([idleExpo()], nudging, idleBeforeNudge), [], "opening a card is not feedback");
  assert.equal(recordExpoFeedback(round, "other"), false);
  assert.equal(recordExpoFeedback(round, "expo"), true);
  const row = idleExpo();
  assert.equal(row.expo?.feedback, true);
  assert.deepEqual(dueNudges([{ ...row, request: { queued: "ask", onScreen: true } }], nudging, idleBeforeNudge), []);
  assert.deepEqual(dueNudges([row], nudging, 2 * idleBeforeNudge), [row]);
  assert.match(nudgeMessage(row), /passe start.*passe expo done --reason/);
  assert.doesNotMatch(nudgeMessage(row), /passe task done/);
  nudged(nudging, row);
  assert.deepEqual(dueNudges([row], nudging, 3 * idleBeforeNudge), []);
  saveExpoReason(round, "Here is why.");
  assert.equal(idleExpo().expo?.feedback, undefined, "a fresh card clears the reminder");
  assert.equal(recordExpoFeedback(round, "expo"), true);
  writeFileSync(join(round, "failed.md"), "# no\n");
  assert.deepEqual(scan().expos?.map((s) => s.expo), [{ dir: round, task: "Fix the gate", unrouted: true }]);
  writeFileSync(join(round, "worktree"), "/tmp/tree\n");
  const routed = scan();
  assert.deepEqual(routed.expos, [], "a routed expo leaves the group");
  assert.deepEqual(routed.sessions.map((s) => s.sessionId), ["worker"]);
  console.log("ok   a round's expo is in the expos group, not the line, until it is routed");
} finally {
  Object.defineProperty(cp, "execFileSync", { value: originalSync });
  syncBuiltinESMExports();
  rmSync(home, { recursive: true, force: true });
}
