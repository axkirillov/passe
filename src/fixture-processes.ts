import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

export type FixtureProcess = { pid: number; ppid: number; args: string };

export function fixturePidsFile(home: string): string {
  return join(home, "fixture-pids");
}

function startedPids(home: string): Set<number> {
  try { return new Set(readFileSync(fixturePidsFile(home), "utf8").split("\n").map(Number).filter((pid) => pid > 0)); }
  catch { return new Set(); }
}

export function fixtureProcesses(started: ReadonlySet<number>, output: string): FixtureProcess[] {
  const processes: FixtureProcess[] = [];
  for (const line of output.split("\n")) {
    const match = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    if (match) processes.push({ pid: Number(match[1]), ppid: Number(match[2]), args: match[3] });
  }
  const roots = processes.filter(({ pid, args }) => started.has(pid) && /^(claude|pi) --session-id /.test(args));
  const owned: FixtureProcess[] = [];
  const seen = new Set<number>();
  function visit(process: FixtureProcess): void {
    if (seen.has(process.pid)) return;
    seen.add(process.pid);
    for (const child of processes.filter(({ ppid }) => ppid === process.pid)) visit(child);
    owned.push(process);
  }
  roots.forEach(visit);
  return owned;
}

export function readFixtureProcesses(home: string): FixtureProcess[] {
  return fixtureProcesses(startedPids(home), execFileSync("ps", ["-axo", "pid=,ppid=,args="], {
    encoding: "utf8", maxBuffer: 8 << 20, timeout: 5_000,
  }));
}

export async function stopFixtureProcesses(home: string): Promise<void> {
  const deadline = Date.now() + 5_000;
  for (;;) {
    const owned = readFixtureProcesses(home);
    if (!owned.length) return;
    if (Date.now() >= deadline) throw new Error(`fixture processes survived cleanup: ${owned.map(({ pid }) => pid).join(", ")}`);
    for (const { pid } of owned) {
      try { process.kill(pid, "SIGKILL"); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error; }
    }
    await sleep(50);
  }
}
