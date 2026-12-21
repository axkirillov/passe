import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import "./fixture-harness-host.ts";
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "passe-relayborder-"));
const queue = join(home, "queue");
const sessions = join(home, "sessions");
for (const dir of [queue, sessions, join(home, "task"), join(home, "relay", "dist")]) {
  mkdirSync(dir, { recursive: true });
}
process.env.RELAY_QUEUE_DIR = queue;
const { installRequests } = await import("./fixture-requests.ts");
installRequests(process.env.RELAY_QUEUE_DIR);
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi", "tmux");
const { installSessionPlugins } = await import("./fixture-session-plugins.ts");
installSessionPlugins();

const calls = join(home, "tmux-calls");
const tmux = join(home, "tmux");
writeFileSync(
  tmux,
  `#!/bin/sh\nprintf '%s\\n' "$*" >> ${JSON.stringify(calls)}\nprintf '%s\\n' 'alive:@1.%1'\n`,
  { mode: 0o755 },
);
chmodSync(tmux, 0o755);
process.env.PASSE_TMUX = tmux;

const marker = join(home, "relay", "dist", "relay.js");
writeFileSync(marker, "setInterval(() => {}, 1e9);\n");

const { scan, stale } = await import("./line.ts");
const { launchedInPane } = await import("./fixture-records.ts");
launchedInPane("alive:@1.%1");
const { movesWaiting, wantMove } = await import("./border.ts");
import type { TaskChoice } from "./agent.ts";
const { moveTo } = await import("./move.ts");
const { askToMove } = await import("./handoff-watch.ts");
const { saveMessage } = await import("./continuation.ts");
const { transcriptFile } = await import("../plugins/claude/transcript.ts");

let fails = 0;
function check(label: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${label}`);
  fails++;
  console.log(`FAIL ${label}\n     got  ${g}\n     want ${w}`);
}

const sessionId = "7cf0aa11-0000-4000-8000-00000000000d";
const cwd = "/Users/nobody/development/worktrees/proofrepo/document-up";
const pidFile = join(home, "relay-pid");
const spawner = join(home, "spawner.cjs");
writeFileSync(
  spawner,
  [
    `const c = require("node:child_process").spawn(process.execPath, [${JSON.stringify(marker)}], { stdio: "ignore" });`,
    `require("node:fs").writeFileSync(${JSON.stringify(pidFile)}, String(c.pid));`,
    "setInterval(() => {}, 1e9);",
  ].join("\n"),
);
const agent = spawn(process.execPath, [spawner, sessionId], { stdio: "ignore" });
if (agent.pid === undefined) throw new Error("no pid");

try {
  for (let i = 0; i < 200 && !existsSync(pidFile); i++) await new Promise((done) => setTimeout(done, 20));
  const relayPid = Number(readFileSync(pidFile, "utf8"));

  writeFileSync(
    join(sessions, `${agent.pid}.json`),
    JSON.stringify({
      pid: agent.pid,
      sessionId,
      cwd,
      kind: "interactive",
      name: "document-up",
      status: "idle",
      statusUpdatedAt: 1,
      tmux: "alive:@1.%1",
    }),
  );
  const transcript = transcriptFile(sessionId, cwd);
  mkdirSync(join(transcript, ".."), { recursive: true });
  writeFileSync(transcript, `${JSON.stringify({ type: "user", message: { role: "user", content: "go" } })}\n`);

  const row = () => {
    stale();
    return scan(null).sessions.find((s) => s.sessionId === sessionId);
  };
  const sent = () =>
    readFileSync(calls, "utf8")
      .split("\n")
      .map((l) => l.replace(/^-u /, ""))
      .filter((l) => l.startsWith("send-keys"));
  const alive = (pid: number) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };

  check("a relay process with no document in the queue is not a relay", row()?.request, undefined);

  const at = Date.now();
  writeFileSync(join(queue, `${at}-${relayPid}.json`), JSON.stringify({ pid: relayPid, id: "20261109-103000-document-up", source: join(cwd, "doc.md"), since: at, task: cwd }));
  const up = row();
  check("the session is seen with a relay window under it once its document is queued", up?.request !== undefined, true);

  saveMessage({ agent: "claude", sessionId }, "Pick up the document work.\n");
  const asked = new Set<string>();
  const asks: string[] = [];
  const ask = async () => {
    const live = movesWaiting(scan(null).sessions.map((s) => s.sessionId === sessionId && target ? { ...s, moving: target } : s));
    for (const row of live) await askToMove(row, asked, async (_row, text) => { asks.push(text); return { ok: true as const }; });
    return live;
  };

  let target: TaskChoice | undefined;
  const wish = wantMove(up!, "pi");
  if (wish.kind === "wait") target = wish.target;
  check("asking to move it only writes the move down", wish, { kind: "wait", target: "pi" });
  check("nothing was sent to the pane", sent(), []);
  check("and the harness is still running", alive(agent.pid), true);
  check("the relay is still running too", alive(relayPid), true);
  await ask();
  check("with the document still up, the session is not asked to hand off", asks, []);
  check("the harness survived the sweep", alive(agent.pid), true);

  process.kill(relayPid, "SIGKILL");
  for (let i = 0; i < 200 && alive(relayPid); i++) await new Promise((done) => setTimeout(done, 20));

  const answered = row();
  check("with the relay gone the row is at the border", answered?.request, undefined);

  const live = await ask();
  check("and the session is asked to run passe handoff", asks.length, 1);

  const moved = await moveTo(live[0]!, live[0]!.moving!);
  check("and it is refused rather than half-done", moved.ok, false);
  check("nothing was typed into the pane either way", sent(), []);
  check("a move that could not finish leaves the harness running", alive(agent.pid), true);
} finally {
  for (const pid of [agent.pid, Number(existsSync(pidFile) ? readFileSync(pidFile, "utf8") : 0)]) {
    try {
      if (pid) process.kill(pid, "SIGKILL");
    } catch {}
  }
}

console.log(fails === 0 ? "\nall ok" : `\n${fails} failed`);
process.exit(fails === 0 ? 0 : 1);
