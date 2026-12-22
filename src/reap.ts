import { execFile, execFileSync, spawn } from "node:child_process";
import { basename } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";

const exec = promisify(execFile);

export type Proc = { pid: number; ppid: number; args: string };
export type Table = Map<number, Proc>;

const muxServers = new Set(["tmux", "zellij"]);

export function parseTable(output: string): Table {
  const table: Table = new Map();
  for (const line of output.split("\n")) {
    const match = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    if (match) table.set(Number(match[1]), { pid: Number(match[1]), ppid: Number(match[2]), args: match[3] });
  }
  return table;
}

const tableArgs = ["-axo", "pid=,ppid=,args="];

export function readTable(): Table {
  return parseTable(execFileSync("ps", tableArgs, { encoding: "utf8", maxBuffer: 8 << 20, timeout: 5_000 }));
}

async function readTableAsync(): Promise<Table> {
  return parseTable((await exec("ps", tableArgs, { encoding: "utf8", maxBuffer: 8 << 20, timeout: 5_000 })).stdout);
}

export function parseCwds(output: string): Map<number, string> {
  const cwds = new Map<number, string>();
  let pid: number | undefined;
  for (const line of output.split("\n")) {
    if (line.startsWith("p")) pid = Number(line.slice(1));
    else if (line.startsWith("n") && pid !== undefined) cwds.set(pid, line.slice(1));
  }
  return cwds;
}

export async function readCwds(): Promise<Map<number, string>> {
  try {
    return parseCwds((await exec("lsof", ["-a", "-d", "cwd", "-u", String(process.getuid?.() ?? ""), "-Fpn"], {
      encoding: "utf8", maxBuffer: 8 << 20, timeout: 10_000,
    })).stdout);
  } catch (e) {
    const out = (e as { stdout?: string }).stdout;
    return out ? parseCwds(out) : new Map();
  }
}

function isMuxServer(proc: Proc): boolean {
  return muxServers.has(basename(proc.args.trim().split(/\s+/)[0] ?? ""));
}

export function descendants(table: Table, roots: Iterable<number>): Set<number> {
  const children = new Map<number, number[]>();
  for (const proc of table.values()) {
    const siblings = children.get(proc.ppid);
    if (siblings) siblings.push(proc.pid);
    else children.set(proc.ppid, [proc.pid]);
  }
  const found = new Set<number>();
  const visit = (pid: number) => {
    if (found.has(pid) || !table.has(pid)) return;
    found.add(pid);
    for (const child of children.get(pid) ?? []) visit(child);
  };
  for (const root of roots) visit(root);
  return found;
}

export function lineage(table: Table, pid: number): Set<number> {
  const line = new Set<number>();
  for (let at = table.get(pid); at && !line.has(at.pid); at = table.get(at.ppid)) line.add(at.pid);
  return line;
}

export function paneRoot(table: Table, pid: number): number | undefined {
  let at = table.get(pid);
  const seen = new Set<number>();
  while (at && !seen.has(at.pid)) {
    seen.add(at.pid);
    const parent = table.get(at.ppid);
    if (!parent) return undefined;
    if (isMuxServer(parent)) return at.pid;
    at = parent;
  }
  return undefined;
}

export type Pane = { root: number; pids: number[] };

export function paneTree(table: Table, pid: number, spare: Iterable<number> = []): Pane | undefined {
  if (!table.has(pid)) return undefined;
  const root = paneRoot(table, pid) ?? pid;
  const keep = new Set<number>([process.pid]);
  for (const one of spare) {
    for (const pid of lineage(table, one)) keep.add(pid);
    for (const pid of descendants(table, [one])) keep.add(pid);
  }
  if (keep.has(root)) return undefined;
  return { root, pids: [...descendants(table, [root])].filter((pid) => !keep.has(pid) && !isMuxServer(table.get(pid)!)) };
}

export function strandedIn(table: Table, cwds: Map<number, string>, dir: string): number[] {
  const inside = (cwd: string | undefined) => cwd !== undefined && (cwd === dir || cwd.startsWith(dir + "/"));
  const ours = lineage(table, process.pid);
  const roots = [...table.values()]
    .filter((proc) => proc.ppid === 1 && inside(cwds.get(proc.pid)) && !ours.has(proc.pid) && !isPasse(proc) && !isAppBundle(proc))
    .map((proc) => proc.pid);
  return [...descendants(table, roots)].filter((pid) => !ours.has(pid));
}

function isAppBundle(proc: Proc): boolean {
  return /^\/Applications\/[^/]+\.app\/Contents\//.test(proc.args);
}

function isPasse(proc: Proc): boolean {
  return /guard-main|Electron\.app\/Contents\/MacOS\/Electron/.test(proc.args);
}

const reaperScript = [
  'root=$1; shift',
  "i=0",
  'while kill -0 "$root" 2>/dev/null; do',
  "  [ $i -ge 100 ] && exit 0",
  "  sleep 0.1",
  "  i=$((i+1))",
  "done",
  'kill -TERM "$@" 2>/dev/null',
  "i=0",
  "while [ $i -lt 20 ]; do",
  "  alive=",
  '  for p; do kill -0 "$p" 2>/dev/null && alive=1; done',
  '  [ -z "$alive" ] && exit 0',
  "  sleep 0.1",
  "  i=$((i+1))",
  "done",
  'kill -KILL "$@" 2>/dev/null',
  "exit 0",
].join("\n");

export function reapOnceGone(pane: Pane | undefined): void {
  if (!pane?.pids.length) return;
  try {
    spawn("/bin/sh", ["-c", reaperScript, "passe-reap", String(pane.root), ...pane.pids.map(String)], { detached: true, stdio: "ignore" }).unref();
  } catch {}
}

export function snapshotPane(pid: number, spare: Iterable<number> = []): Pane | undefined {
  try { return paneTree(readTable(), pid, spare); } catch { return undefined; }
}

function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; }
  catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; }
}

function send(pid: number, signal: NodeJS.Signals): void {
  try { process.kill(pid, signal); } catch {}
}

export async function reapNow(pids: readonly number[], graceMs = 2_000): Promise<number[]> {
  for (const pid of pids) send(pid, "SIGTERM");
  const deadline = Date.now() + graceMs;
  while (pids.some(alive) && Date.now() < deadline) await sleep(50);
  const stubborn = pids.filter(alive);
  for (const pid of stubborn) send(pid, "SIGKILL");
  return stubborn;
}

export async function strandedNow(dir: string): Promise<number[]> {
  try {
    const [table, cwds] = await Promise.all([readTableAsync(), readCwds()]);
    return strandedIn(table, cwds, dir);
  } catch { return []; }
}
