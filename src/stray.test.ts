import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "passe-stray-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi", "tmux");
const sessions = join(home, "sessions");
mkdirSync(sessions, { recursive: true });
mkdirSync(process.env.RELAY_QUEUE_DIR, { recursive: true });

const onePane = join(home, "tmux-one-pane");
writeFileSync(onePane, "#!/bin/sh\nprintf '%s\\n' 'alive:@1.%1'\n", { mode: 0o755 });
const calls = join(home, "tmux-calls");
const watched = join(home, "tmux-watched");
writeFileSync(
  watched,
  `#!/bin/sh\nprintf '%s\\n' "$*" >> ${JSON.stringify(calls)}\nprintf '%s\\n' 'alive:@1.%1'\n`,
  { mode: 0o755 },
);
const noTmux = join(home, "tmux-refuses");
writeFileSync(noTmux, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
process.env.PASSE_TMUX = onePane;

const { scan } = await import("./line.ts");
const { endStray, reviveStray } = await import("./stray.ts");
const { focus, killSession } = await import("./fixture-tmux.ts");
const { launchedInPane } = await import("./fixture-records.ts");
for (const pane of ["alive:@1.%1", "alive:@531.%531", "alive:@99.%99", "alive:@98.%98", "alive:@97.%97"]) launchedInPane(pane);

const children: number[] = [];

let fails = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${name}`);
  fails++;
  console.log(`FAIL ${name}\n     got  ${g}\n     want ${w}`);
}

function record(pid: number, sessionId: string, worktree: string, extra: Record<string, unknown> = {}) {
  writeFileSync(
    join(sessions, `${pid}.json`),
    JSON.stringify({
      pid,
      sessionId,
      cwd: `/Users/nobody/repos/worktrees/a-repo/${worktree}`,
      kind: "interactive",
      name: `w-${pid}`,
      status: "idle",
      statusUpdatedAt: 1,
      ...extra,
    }),
  );
}

function claudeish(sessionId: string, deaf = false): number {
  const body = deaf
    ? "process.on('SIGTERM', () => {}); setInterval(() => {}, 1e9)"
    : "setInterval(() => {}, 1e9)";
  const child = spawn(process.execPath, ["-e", body, sessionId], { stdio: "ignore" });
  if (child.pid === undefined) throw new Error("no pid");
  children.push(child.pid);
  return child.pid;
}

const olderThanPsCanTell = () => new Promise((done) => setTimeout(done, 1_100));

function row(worktree: string) {
  return scan().sessions.find((s) => s.worktree === worktree);
}

try {

  const here = "3d1f0e2a-0000-4000-8000-00000000000a";
  const stray = "3d1f0e2a-0000-4000-8000-00000000000b";
  const outside = "3d1f0e2a-0000-4000-8000-00000000000c";
  record(claudeish(here), here, "has-a-pane", { tmux: "alive:@1.%1" });
  record(claudeish(stray), stray, "lost-its-pane", { tmux: "alive:@531.%531" });
  record(claudeish(outside), outside, "never-had-one");
  await olderThanPsCanTell();

  check("a record whose pane is there is read as it says", row("has-a-pane")?.bucket, "idle");
  check("and keeps the pane, because it can be acted through", row("has-a-pane")?.address, "alive:@1.%1");

  check("a record whose pane is gone is not idle", row("lost-its-pane")?.bucket, "noWindow");
  check("it says what it is", row("lost-its-pane")?.detail, "window gone — still running");
  check(
    "and its pane is dropped, so nothing can be sent through a name that outlived it",
    row("lost-its-pane")?.address,
    undefined,
  );

  check("a session that never had a pane is not in the line", row("never-had-one"), undefined);


  process.env.PASSE_TMUX = noTmux;
  check("with no answer from tmux, the stray reads as its record says", row("lost-its-pane")?.bucket, "idle");
  check("and gets its pane back", row("lost-its-pane")?.address, "alive:@531.%531");
  process.env.PASSE_TMUX = onePane;


  process.env.PASSE_TMUX = watched;
  check("a kill through a pane that is gone does not happen", killSession("alive:@531.%531"), false);
  focus("alive:@531.%531");
  const asked = existsSync(calls) ? readFileSync(calls, "utf8") : "";
  check("and tmux was never asked to kill anything", asked.includes("kill-session"), false);
  check("nor to switch to it", asked.includes("switch-client"), false);
  check("a kill through a pane that is there does", killSession("alive:@1.%1"), true);
  check("and tmux was asked", readFileSync(calls, "utf8").includes("kill-session"), true);
  process.env.PASSE_TMUX = onePane;


  const deafId = "3d1f0e2a-0000-4000-8000-00000000000d";
  const deafPid = claudeish(deafId, true);
  record(deafPid, deafId, "will-not-listen", { tmux: "alive:@99.%99" });
  await olderThanPsCanTell();
  const deaf = row("will-not-listen")!;
  check("it is a stray", deaf.bucket, "noWindow");

  const done = await endStray(deaf);
  check("a session that ignores SIGTERM is still ended", done.ok, true);
  check("its record goes with it", existsSync(join(sessions, `${deafPid}.json`)), false);
  check("and the row with the record", row("will-not-listen"), undefined);


  const politeId = "3d1f0e2a-0000-4000-8000-00000000000e";
  const politePid = claudeish(politeId);
  record(politePid, politeId, "goes-quietly", { tmux: "alive:@98.%98" });
  const polite = await endStray(row("goes-quietly")!);
  check("so is one that takes the first signal", polite.ok, true);
  check("its record goes too", existsSync(join(sessions, `${politePid}.json`)), false);



  const homelessId = "3d1f0e2a-0000-4000-8000-00000000000f";
  const homelessPid = claudeish(homelessId);
  record(homelessPid, homelessId, "worktree-deleted", { tmux: "alive:@97.%97" });
  let reopened = false;
  const homeless = await reviveStray(row("worktree-deleted")!, async () => {
    reopened = true;
    return { ok: true };
  });
  check("a stray whose worktree is gone cannot be brought back", homeless.ok, false);
  check("and says why before anything is stopped", !homeless.ok && homeless.why.endsWith("Nothing was stopped."), true);
  check("so its process is left running", (() => { try { process.kill(homelessPid, 0); return true; } catch { return false; } })(), true);
  check("and its record stays", existsSync(join(sessions, `${homelessPid}.json`)), true);
  check("and nothing was reopened", reopened, false);

  console.log(fails === 0 ? "\nall ok" : `\n${fails} failed`);
} finally {
  for (const pid of children) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {}
  }
}

process.exit(fails === 0 ? 0 : 1);
