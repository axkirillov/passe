import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { descendants, paneTree, parseCwds, parseTable, reapOnceGone, readTable, reapNow, strandedIn, strandedNow } from "./reap.ts";

const fleet = parseTable(`
  1 0 /sbin/launchd
  100 1 /opt/homebrew/bin/tmux
  200 100 nvim +Claude
  201 200 nvim --embed
  202 201 claude --session-id source
  203 202 /bin/zsh -c relay doc.md
  204 202 process-compose up
  205 204 mysqld
  300 100 nvim +Claude
  301 300 nvim --embed
  302 301 claude --session-id target
  400 1 nvim --embed
  401 400 claude --session-id stranded
`);

const source = paneTree(fleet, 202);
assert.equal(source?.root, 200, "the pane's root is the process the mux server started");
assert.deepEqual(source?.pids.sort((a, b) => a - b), [200, 201, 202, 203, 204, 205], "the whole pane goes, and nothing in another pane");

assert.deepEqual(paneTree(fleet, 401)?.pids.sort((a, b) => a - b), [401], "outside a mux only the agent's own tree is taken");
assert.equal(paneTree(fleet, 999), undefined);
assert.equal(paneTree(fleet, 202, [200]), undefined, "a spared root means nothing is reaped");

const shared = parseTable(`
  100 1 tmux
  200 100 nvim +Claude
  201 200 claude --session-id source
  202 201 nvim +Claude
  203 202 claude --session-id target
`);
assert.equal(paneTree(shared, 201, [203]), undefined, "a pane that leads to the handoff target is left alone");

const strandedFleet = parseTable(`
  1 0 /sbin/launchd
  10 1 process-compose up
  11 10 mysqld
  12 11 mysqld-helper
  20 1 php -S localhost:8000
  30 1 process-compose up
  40 1 /Users/x/passe/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron .
  50 1 node /Users/x/passe/src/guard-main.ts
  60 1 login
  61 60 -zsh
  70 1 /Applications/OrbStack.app/Contents/Frameworks/OrbStack Helper.app/Contents/MacOS/OrbStack Helper vmgr -build-id macho:f0 -handoff
`);
const cwds = parseCwds(["p10", "n/w/feature", "p11", "n/w/feature/.devshell/mysql", "p20", "n/w/feature/app", "p30", "n/w/feature-two",
  "p40", "n/w/feature", "p50", "n/w/feature", "p61", "n/w/feature", "p70", "n/w/feature"].join("\n"));
assert.deepEqual(strandedIn(strandedFleet, cwds, "/w/feature").sort((a, b) => a - b), [10, 11, 12, 20],
  "orphans inside the worktree and their children go; a sibling worktree, passe, guard, a terminal shell and an app that a command in it started stay");

assert.deepEqual([...descendants(fleet, [204])].sort((a, b) => a - b), [204, 205]);

const scratch = realpathSync(mkdtempSync(join(tmpdir(), "passe-reap-")));
const stubborn = "process.on('SIGHUP', () => {}); process.on('SIGTERM', () => {}); setInterval(() => {}, 1000);";

function gone(pid: number): boolean {
  try { process.kill(pid, 0); return false; } catch (e) { return (e as NodeJS.ErrnoException).code === "ESRCH"; }
}

async function until(check: () => boolean, ms: number): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (check()) return true;
    await sleep(50);
  }
  return check();
}

async function pidFrom(file: string): Promise<number> {
  assert.ok(await until(() => existsSync(file) && readFileSync(file, "utf8").trim().length > 0, 15_000), `${file} was written`);
  return Number(readFileSync(file, "utf8").trim());
}

const strays: number[] = [];
try {
  const childFile = join(scratch, "child.pid");
  const root = spawn(process.execPath, ["-e", `
    const { spawn } = require('node:child_process');
    const { writeFileSync } = require('node:fs');
    const child = spawn(process.execPath, ['-e', ${JSON.stringify(stubborn)}], { stdio: 'ignore' });
    writeFileSync(process.argv[1], String(child.pid));
    setInterval(() => {}, 1000);
  `, childFile], { stdio: "ignore" });
  const child = await pidFrom(childFile);
  strays.push(root.pid!, child);

  const pane = { root: root.pid!, pids: [...descendants(readTable(), [root.pid!])] };
  assert.deepEqual(pane.pids.sort((a, b) => a - b), [root.pid!, child].sort((a, b) => a - b));
  reapOnceGone(pane);
  await sleep(800);
  assert.ok(!gone(child), "nothing is signalled while the pane's root is still running");

  process.kill(root.pid!, "SIGHUP");
  assert.ok(await until(() => gone(root.pid!), 2_000), "the root hangs up as a pane does");
  assert.ok(await until(() => gone(child), 15_000), "a child that ignores SIGHUP and SIGTERM is killed once the pane is gone");

  const worktree = join(scratch, "worktree");
  const outside = join(scratch, "worktree-two");
  mkdirSync(worktree);
  mkdirSync(outside);
  const daemon = (dir: string, file: string) => spawn("/bin/sh", ["-c",
    `cd "$1" && ("$2" -e "$3" & echo $! > "$4")`, "sh", dir, process.execPath, stubborn, file], { stdio: "ignore" });
  daemon(worktree, join(scratch, "inside.pid"));
  daemon(outside, join(scratch, "outside.pid"));
  const inside = await pidFrom(join(scratch, "inside.pid"));
  const neighbour = await pidFrom(join(scratch, "outside.pid"));
  strays.push(inside, neighbour);
  assert.ok(await until(() => { const table = readTable(); return table.get(inside)?.ppid === 1 && table.get(neighbour)?.ppid === 1; }, 10_000), "both daemons are orphaned");

  const reaped = await strandedNow(worktree);
  await reapNow(reaped);
  assert.ok(reaped.includes(inside), "the orphan inside the worktree is found by its cwd");
  assert.ok(!reaped.includes(neighbour), "a sibling worktree with a longer name is not inside");
  assert.ok(await until(() => gone(inside), 10_000), "the orphan that ignores SIGHUP and SIGTERM is killed");
  assert.ok(!gone(neighbour), "the orphan outside the worktree keeps running");
} finally {
  for (const pid of strays) { try { process.kill(pid, "SIGKILL"); } catch {} }
  rmSync(scratch, { recursive: true, force: true });
}
