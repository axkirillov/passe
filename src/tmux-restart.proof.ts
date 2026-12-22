import { execFileSync } from "node:child_process";

import type { Session } from "./line.ts";
import { stopServer } from "../plugins/tmux/restart.ts";

const socket = `passe-restart-proof-${process.pid}`;
const tmux = (args: string[]) => execFileSync("/opt/homebrew/bin/tmux", ["-L", socket, "-f", "/dev/null", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

tmux(["new-session", "-d", "-s", "a", "sleep 600"]);
tmux(["new-session", "-d", "-s", "b", "sh -c 'trap \"\" HUP; sleep 600'"]);
tmux(["new-session", "-d", "-s", "c", "sleep 600"]);
const pids = tmux(["list-panes", "-a", "-F", "#{pane_pid}"]).split("\n").map(Number);
process.kill(pids[2], "SIGSTOP");
const sessions = pids.map((pid, i) => ({ pid, sessionId: `s${i}`, worktree: `w${i}`, address: `x:@${i}.%${i}` }) as Session);

const done = await stopServer(sessions, {
  tmux,
  alive: (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } },
  signal: (pid, signal) => { console.log(`signal ${signal} ${pid}`); try { process.kill(pid, signal); } catch {} },
  sleep: () => new Promise((r) => setTimeout(r, 100)),
  strand: () => {},
  unstrand: () => {},
  patience: 2_000,
});
console.log(JSON.stringify(done));
console.log("alive after:", pids.filter((pid) => { try { process.kill(pid, 0); return true; } catch { return false; } }));
let up = true; try { tmux(["list-sessions"]); } catch { up = false; }
console.log("server up after:", up);
