import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import assert from "node:assert/strict";
import cp from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "passe-line-pane-"));
process.env.HOME = home;
process.env.RELAY_QUEUE_DIR = join(home, "queue");
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi", "tmux");
process.env.PASSE_TMUX = join(home, "tmux-fixture");
const originalSync = cp.execFileSync;

const processes = [
  "380 1 S 00:01 nvim log +Claude",
  "390 380 S 00:01 nvim --embed log +Claude",
  "400 390 S 00:01 claude --session-id unrecorded",
  "500 1 S 00:01 claude --session-id recorded",
  "600 1 S 00:01 claude --session-id outside",
].join("\n") + "\n";
const panes = [
  `work:@2.%7\t380\t${home}\t100`,
  `other:@3.%8\t700\t${home}\t100`,
].join("\n") + "\n";

try {
  Object.defineProperty(cp, "execFileSync", { value: (command: string) => command === "/bin/ps" ? processes : panes });
  syncBuiltinESMExports();
  const { scan } = await import("./line.ts");
  const { launchedInPane } = await import("./fixture-records.ts");
  for (const pane of ["work:@2.%7", "other:@3.%8"]) launchedInPane(pane, home);
  mkdirSync(join(home, "sessions"));
  const record = (pid: number, sessionId: string, tmux?: string) =>
    writeFileSync(join(home, "sessions", `${pid}.json`), JSON.stringify({ pid, sessionId, cwd: home, name: sessionId, kind: "interactive", status: "idle", startedAt: 100, ...(tmux ? { tmux } : {}) }));
  record(400, "unrecorded");
  record(500, "recorded", "other:@3.%8");
  record(600, "outside");

  const sessions = new Map(scan().sessions.map((session) => [session.sessionId, session]));
  assert.equal(sessions.get("unrecorded")?.address, "work:@2.%7", "a Claude session that did not record its pane is placed in the pane its process runs under");
  assert.equal(sessions.get("unrecorded")?.pane, "work:@2.%7");
  assert.equal(sessions.get("recorded")?.address, "other:@3.%8", "a recorded pane is kept");
  console.log("ok   a session without a recorded pane gets the pane its process runs under");
  assert.equal(sessions.has("outside"), false, "a Claude session outside every pane is not in the line");
  console.log("ok   a Claude session started in a terminal outside tmux is not shown");
} finally {
  Object.defineProperty(cp, "execFileSync", { value: originalSync });
  syncBuiltinESMExports();
  rmSync(home, { recursive: true, force: true });
}
