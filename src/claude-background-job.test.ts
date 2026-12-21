import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "passe-claude-background-job-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi");
const sessions = join(home, "sessions");
mkdirSync(sessions, { recursive: true });
mkdirSync(process.env.RELAY_QUEUE_DIR, { recursive: true });

const tmux = join(home, "tmux");
writeFileSync(tmux, `#!/bin/sh\nprintf '%s\\n' 'alive:@1.%1'\n`, { mode: 0o755 });
process.env.PASSE_TMUX = tmux;

const { scan } = await import("./line.ts");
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

function claude(sessionId: string, worktree: string, status: string): number {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1e9)", sessionId], { stdio: "ignore" });
  if (child.pid === undefined) throw new Error("no pid");
  children.push(child.pid);
  writeFileSync(
    join(sessions, `${child.pid}.json`),
    JSON.stringify({
      pid: child.pid,
      sessionId,
      cwd: `/Users/nobody/repos/worktrees/a-repo/${worktree}`,
      kind: "interactive",
      name: worktree,
      status,
      statusUpdatedAt: 1,
      tmux: "alive:@1.%1",
    }),
  );
  return child.pid;
}

const row = (worktree: string) => scan().sessions.find((s) => s.worktree === worktree);
const read = (worktree: string) => [row(worktree)?.bucket, row(worktree)?.detail];

try {
  claude("6a7b0c1d-0000-4000-8000-00000000000a", "polling-for-a-merge", "shell");
  claude("6a7b0c1d-0000-4000-8000-00000000000b", "running-a-command", "busy");

  check("a Claude turn that ended with a job left behind is waiting on it", read("polling-for-a-merge"), ["working", "waiting on background job"]);
  check("a Claude command in the foreground is still mid-turn", read("running-a-command"), ["working", "mid-turn"]);

} finally {
  for (const pid of children) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {}
  }
}

console.log(fails === 0 ? "\nall ok" : `\n${fails} failed`);
process.exit(fails === 0 ? 0 : 1);
