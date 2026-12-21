import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "passe-line-pi-expo-"));
process.env.HOME = home;
process.env.RELAY_QUEUE_DIR = join(home, "queue");
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi", "tmux");
const tree = join(home, "expo-folder", "expo-20261119-144246-fix-the-gate");
const transcripts = join(home, "pi-sessions", "--fixture--");
for (const dir of [tree, transcripts, process.env.RELAY_QUEUE_DIR]) mkdirSync(dir, { recursive: true });

const tmux = join(home, "tmux");
writeFileSync(tmux, `#!/bin/sh\nprintf '%s\\n' 'expo:@1.%1\t${process.pid}\t${tree}\t${Math.floor(Date.now() / 1000)}'\n`, { mode: 0o755 });
process.env.PASSE_TMUX = tmux;

const agent = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { argv0: "pi", cwd: tree, stdio: "ignore" });
if (!agent.pid) throw new Error("could not start fixture pi");

const sessionId = "22222222-2222-4222-8222-222222222222";
writeFileSync(join(transcripts, "expo.jsonl"), [
  { type: "session", version: 3, id: sessionId, timestamp: new Date().toISOString(), cwd: tree },
  { type: "message", id: "u", parentId: null, timestamp: new Date().toISOString(), message: { role: "user", content: "route it" } },
].map((entry) => JSON.stringify(entry)).join("\n") + "\n");

try {
  const { scan } = await import("./line.ts");
  const { launchedInPane } = await import("./fixture-records.ts");
  launchedInPane("expo:@1.%1", tree, "pi");
  await new Promise((resolve) => agent.once("spawn", resolve));
  const seen = Date.now() + 5_000;
  while (!scan().sessions.length && Date.now() < seen) await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(scan().sessions.map((s) => s.sessionId), [sessionId]);

  const round = join(home, "task", "tasks", "20261119-144246-fix-the-gate", "round");
  mkdirSync(round, { recursive: true });
  writeFileSync(join(round, "expo.json"), JSON.stringify({ pid: agent.pid, sessionId, started: 100, cwd: tree, agent: "pi", address: "expo:@1.%1" }));
  writeFileSync(join(round, "accepted.md"), "Fix the gate\n");
  writeFileSync(join(home, "task", "expo-folders"), tree + "\n");
  const line = scan();
  assert.deepEqual(line.sessions, [], "a pi expo is not a working session");
  assert.deepEqual(line.expos?.map((s) => [s.sessionId, s.agent, s.expo]), [[sessionId, "pi", { dir: round, task: "Fix the gate", unrouted: false }]]);

  writeFileSync(join(round, "worktree"), "/tmp/tree\n");
  const routed = scan();
  assert.deepEqual(routed.expos, [], "a routed pi expo leaves the group");
  assert.deepEqual(routed.sessions, [], "a routed pi expo does not come back as a session");
  assert.deepEqual(routed.gone, []);
  console.log("ok   a pi expo is in the expos group, not the line, and leaves both once routed");
} finally {
  agent.kill();
  rmSync(home, { recursive: true, force: true });
}
