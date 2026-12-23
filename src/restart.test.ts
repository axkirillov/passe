import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import "./fixture-catalog.ts";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "passe-restart-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { installRequests } = await import("./fixture-requests.ts");
installRequests(process.env.RELAY_QUEUE_DIR);
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi", "tmux");
const sessions = join(home, "sessions");
mkdirSync(sessions, { recursive: true });
mkdirSync(process.env.RELAY_QUEUE_DIR, { recursive: true });

const calls = join(home, "tmux-calls");
const watched = join(home, "tmux-watched");
writeFileSync(
  watched,
  `#!/bin/sh\nprintf '%s\\n' "$*" >> ${JSON.stringify(calls)}\nprintf '%s\\n' 'alive:@1.%1'\n`,
  { mode: 0o755 },
);
process.env.PASSE_TMUX = watched;

const { scan } = await import("./line.ts");
const { beginLeaving, changeState, createRecord } = await import("./session-record.ts");
const { restartFor, withRestart } = await import("./rowmenu.ts");
const { respawn } = await import("./fixture-tmux.ts");
const { resumeCommand } = await import("./restarts.ts");
const { specIn } = await import("./fixture-pane-command.ts");
const { launchedInPane } = await import("./fixture-records.ts");
launchedInPane("alive:@1.%1");

const children: number[] = [];

let fails = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${name}`);
  fails++;
  console.log(`FAIL ${name}\n     got  ${g}\n     want ${w}`);
}

function record(pid: number, sessionId: string, worktree: string, status: string) {
  writeFileSync(
    join(sessions, `${pid}.json`),
    JSON.stringify({
      pid,
      sessionId,
      cwd: `/Users/nobody/repos/worktrees/a-repo/${worktree}`,
      kind: "interactive",
      name: `w-${pid}`,
      status,
      statusUpdatedAt: 1,
      tmux: "alive:@1.%1",
    }),
  );
}

function withRelay(sessionId: string, pidFile: string): number {
  const marker = join(home, "relay", "dist", "relay.js");
  mkdirSync(join(home, "relay", "dist"), { recursive: true });
  writeFileSync(marker, "setInterval(() => {}, 1e9);\n");
  const spawner = join(home, "spawner.cjs");
  writeFileSync(
    spawner,
    [
      `const c = require("node:child_process").spawn(process.execPath, [${JSON.stringify(marker)}], { stdio: "ignore" });`,
      `require("node:fs").writeFileSync(${JSON.stringify(pidFile)}, String(c.pid));`,
      "setInterval(() => {}, 1e9);",
    ].join("\n"),
  );
  const child = spawn(process.execPath, [spawner, sessionId], { stdio: "ignore" });
  if (child.pid === undefined) throw new Error("no pid");
  children.push(child.pid);
  return child.pid;
}

function claudeish(sessionId: string): number {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1e9)", sessionId], {
    stdio: "ignore",
  });
  if (child.pid === undefined) throw new Error("no pid");
  children.push(child.pid);
  return child.pid;
}

function leaving<T>(sessionId: string, worktree: string, intent: "restart" | "move" | "handoff", detail: Record<string, unknown>, look: () => T): T {
  const made = createRecord(
    { origin: "found", agent: "claude", harnessId: sessionId, state: "live", run: { worktree: `/Users/nobody/repos/worktrees/a-repo/${worktree}`, startedAt: 1 } },
    { cause: "fixture", by: "window" },
  );
  beginLeaving(made.id, { intent, within: 60_000, by: "window", detail }, { cause: "fixture", by: "window" });
  try {
    return look();
  } finally {
    changeState(made.id, "ended", { cause: "fixture", by: "window" });
  }
}

const restartingAt = (label: string) => ({ want: { flag: "", label } });

function sent(): string[] {
  try {
    return readFileSync(calls, "utf8").split("\n").filter(Boolean).map((line) => line.replace(/^-u /, ""));
  } catch {
    return [];
  }
}

try {
  console.log("-- what a menu pick turns into --");
  check("a leaf on a Claude model resolves to its level alone", restartFor("pick:opus:xhigh"), { flag: "--effort xhigh", label: "XHigh", choice: { model: "opus", effort: "xhigh" } });
  check("the top of the range", restartFor("pick:fable:max"), { flag: "--effort max", label: "Max", choice: { model: "fable", effort: "max" } });
  check("Sonnet is not a model the menu offers, so it is not one a restart can carry", restartFor("pick:sonnet:xhigh" as never), undefined);
  check("a pi model carries its thinking level into the restart path", restartFor("pick:astra:high"), { flag: "--thinking high", label: "High", choice: { model: "astra", effort: "high" } });
  check("a level that model does not offer resolves to nothing", restartFor("pick:fable:low" as never), undefined);
  check("an item that is not a restart", restartFor("first"), undefined);
  check(
    "a level nobody offered, arriving from a renderer that made it up",
    restartFor("pick:opus:; rm -rf /" as never),
    undefined,
  );
  check("a move is not a restart", restartFor("move:fable:max"), undefined);

  console.log("-- the restart carries the level, and nothing else --");
  const queued = withRestart(undefined, restartFor("pick:opus:xhigh")!);
  check("one leaf queues one level", queued, { flag: "--effort xhigh", label: "XHigh", choice: { model: "opus", effort: "xhigh" } });
  check("the flag the pane is sent names no model", queued!.flag, "--effort xhigh");
  check("picking the same leaf again clears it", withRestart(queued, restartFor("pick:opus:xhigh")!), undefined);
  check(
    "another level on the same model replaces it",
    withRestart(queued, restartFor("pick:opus:max")!),
    { flag: "--effort max", label: "Max", choice: { model: "opus", effort: "max" } },
  );

  console.log("-- a pending restart says so on the row --");
  const busy = "5e1f0e2a-0000-4000-8000-00000000000a";
  const idle = "5e1f0e2a-0000-4000-8000-00000000000b";
  record(claudeish(busy), busy, "still-working", "busy");
  record(claudeish(idle), idle, "between-turns", "idle");

  const row = (worktree: string) => scan(null).sessions.find((s) => s.worktree === worktree);

  check("with nothing pending it just says what it is doing", row("still-working")?.detail, "mid-turn");
  check(
    "in the second after an answer it says what is coming",
    leaving(busy, "still-working", "restart", restartingAt("Max"), () => row("still-working")?.detail),
    "mid-turn · restarting at Max",
  );
  check("and the level rides on the row itself", leaving(busy, "still-working", "restart", restartingAt("Max"), () => row("still-working")?.restarting), "Max");
  check("a restart a plugin asked for names what it adds", leaving(busy, "still-working", "restart", { want: { flag: "", label: "Artifacts", with: true } }, () => row("still-working")?.detail), "mid-turn · restarting with Artifacts");
  check("a queued Chrome restart reads naturally", leaving(busy, "still-working", "restart", restartingAt("Chrome"), () => row("still-working")?.detail), "mid-turn · restarting with Chrome");
  check(
    "a row with nothing queued is untouched",
    leaving(busy, "still-working", "restart", restartingAt("Max"), () => row("between-turns")?.restarting),
    undefined,
  );

  console.log("-- a row at the relay border waits for the answer --");
  const border = "5e1f0e2a-0000-4000-8000-00000000000c";
  const pidFile = join(home, "relay-pid");
  record(withRelay(border, pidFile), border, "document-up", "idle");
  for (let i = 0; i < 100 && !existsSync(pidFile); i++) await new Promise((done) => setTimeout(done, 20));
  const borderRelay = Number(readFileSync(pidFile, "utf8"));
  children.push(borderRelay);
  writeFileSync(join(process.env.RELAY_QUEUE_DIR!, `${Date.now()}-${borderRelay}.json`), JSON.stringify({ pid: borderRelay, since: Date.now() }));

  const held = (label: string) => leaving(border, "document-up", "restart", restartingAt(label), () => row("document-up"));
  check("a session with a relay up is in the bucket that wants you", held("Max")?.bucket, "needsYou");
  check(
    "and a restart kept behind it waits for the answer",
    held("Max")?.detail,
    "request window waiting · restarting at Max once you answer",
  );
  check("a Chrome restart waits for the answer", held("Chrome")?.detail, "request window waiting · restarting with Chrome once you answer");

  const going = (target: "pi" | "claude" | "astra") =>
    leaving(border, "document-up", "move", { target }, () => row("document-up"));
  check("a move waiting on that request says so on the row", going("pi")?.detail, "request window waiting · moving to pi once you answer");
  check("and the target rides on the row itself", going("pi")?.moving, "pi");
  check("Astra is named while a relay holds its move", going("astra")?.detail, "request window waiting · moving to Astra once you answer");
  check("the Astra choice rides on the row itself", going("astra")?.moving, "astra");
  check("the other direction reads the same way", going("claude")?.detail, "request window waiting · moving to Claude once you answer");
  check(
    "a row with no move pending carries none",
    leaving(border, "document-up", "move", { target: "pi" }, () => row("between-turns")?.moving),
    undefined,
  );
  check(
    "with no relay in the way the row says it is handing off while it waits for the message",
    leaving(idle, "between-turns", "move", { target: "pi" }, () => row("between-turns")?.detail),
    "handing off to pi",
  );
  check(
    "Astra is named while waiting for the handoff message",
    leaving(idle, "between-turns", "move", { target: "astra" }, () => row("between-turns")?.detail),
    "handing off to Astra",
  );

  const running = (agent: "pi" | "claude") =>
    leaving(border, "document-up", "handoff", { agent }, () => row("document-up"));
  check("a handoff already running takes the row over", running("pi")?.detail, "handing off to pi");
  check("and the other direction reads the same way", running("claude")?.detail, "handing off to Claude");
  check("the target rides on the row", running("pi")?.handingOff, "pi");
  check(
    "a row handing off between turns counts as working, not idle",
    leaving(idle, "between-turns", "handoff", { agent: "pi" }, () => (({ bucket, detail }) => ({ bucket, detail }))(row("between-turns")!)),
    { bucket: "working", detail: "handing off to pi" },
  );
  check(
    "and so does one with a move queued",
    leaving(idle, "between-turns", "move", { target: "pi" }, () => row("between-turns")?.bucket),
    "working",
  );
  check(
    "a row with no handoff running carries none",
    leaving(border, "document-up", "handoff", { agent: "pi" }, () => row("between-turns")?.handingOff),
    undefined,
  );

  console.log("-- the pane's process is replaced by the resumed agent --");
  writeFileSync(calls, "");
  const atMax = resumeCommand("claude", idle, "--effort max");
  check("the restart is taken", respawn("alive:@1.%1", atMax, "/w"), { ok: true, address: "alive:@1.%1" });
  check("tmux respawns the pane in the session's directory with the resume", sent(), [`respawn-pane -k -t alive:@1.%1 -c /w ${atMax}`]);
  writeFileSync(calls, "");
  const withChrome = resumeCommand("claude", idle, "--chrome");
  check("Chrome restart is accepted by the pane", respawn("alive:@1.%1", withChrome, "/w").ok, true);
  check("Chrome flag reaches the resume", specIn(withChrome)?.argv.includes("--chrome"), true);
} finally {
  for (const pid of children) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // already gone
    }
  }
}

console.log(fails === 0 ? "\nall ok" : `\n${fails} failed`);
process.exit(fails === 0 ? 0 : 1);
