import { execFile } from "node:child_process";
import { appendFile, rename, stat } from "node:fs/promises";
import { join } from "node:path";
import { performance } from "node:perf_hooks";

import { stamp } from "./guard.ts";
import { CommandWindow, commandSourceMap, observeSyncCommands } from "./sync-commands.ts";
import type { LifecycleTiming } from "./window-lifecycle.ts";
import { stallDetails, type StallDetail } from "./stall-detail.ts";
import { taskHome } from "./paths.ts";
import type { SlowHost } from "./session-host.ts";

export type Slow =
  | { what: "stall"; ms: number; syncCommands?: ReturnType<CommandWindow["report"]>; detail?: StallDetail; build?: string }
  | ({ what: "lifecycle"; build?: string } & LifecycleTiming)
  | { what: "busy"; job: string; ms: number; phases?: Record<string, number> }
  | { what: "document"; loadMs: number; queuedMs: number; url: string }
  | { what: "unresponsive"; view: string; ms?: number }
  | { what: "input"; event: string; ms: number }
  | ({ what: "host status" } & SlowHost);

export type Hog = { pid: number; rssMb: number; cpu: number; command: string };

export type Machine = { pressure?: string; swapUsedMb?: number; hogs: Hog[] };

export const stallOverMs = 200;
export const documentOverMs = 1_000;
const stallCheckMs = 100;
const collectionReportMs = 50;
const machineFreshMs = 5_000;
const logCapBytes = 5 * 1024 * 1024;
const hogCount = 5;

export function slowLog(): string {
  return join(taskHome(), "slow.log");
}

export function pressureName(level: string): string | undefined {
  return { "1": "normal", "2": "warn", "4": "critical" }[level.trim()];
}

export function swapUsedMb(swapusage: string): number | undefined {
  const used = /used = ([\d.]+)M/.exec(swapusage);
  return used ? Math.round(Number(used[1])) : undefined;
}

export function hogs(ps: string, count = hogCount): Hog[] {
  const found: Hog[] = [];
  for (const row of ps.split("\n")) {
    const m = /^\s*(\d+)\s+(\d+)\s+([\d.]+)\s+(.+)$/.exec(row);
    if (!m) continue;
    found.push({ pid: Number(m[1]), rssMb: Math.round(Number(m[2]) / 1024), cpu: Number(m[3]), command: m[4].trim().slice(0, 160) });
  }
  return found.sort((a, b) => b.rssMb - a.rssMb).slice(0, count);
}

export function slowLine(slow: Slow, machine: Machine | undefined, at: Date): string {
  return `${JSON.stringify({ at: stamp(at), ...slow, ...(machine ?? {}) })}\n`;
}

export function stallWatcher(now: () => number, overMs: number, report: (ms: number) => void) {
  let last = now();
  return function check(everyMs: number): void {
    const at = now();
    const late = at - last - everyMs;
    last = at;
    if (late > overMs) report(Math.round(late));
  };
}

function run(file: string, args: string[]): Promise<string> {
  return new Promise(done => {
    execFile(file, args, { timeout: 10_000, maxBuffer: 4 * 1024 * 1024 }, (_error, stdout) => done(String(stdout ?? "")));
  });
}

async function readMachine(): Promise<Machine> {
  const [level, swap, ps] = await Promise.all([
    run("/usr/sbin/sysctl", ["-n", "kern.memorystatus_vm_pressure_level"]),
    run("/usr/sbin/sysctl", ["-n", "vm.swapusage"]),
    run("/bin/ps", ["-axo", "pid=,rss=,%cpu=,comm="]),
  ]);
  return { pressure: pressureName(level), swapUsedMb: swapUsedMb(swap), hogs: hogs(ps) };
}

let lastMachine: { at: number; reading: Promise<Machine> } | undefined;

function machineNow(): Promise<Machine> {
  const at = Date.now();
  if (!lastMachine || at - lastMachine.at > machineFreshMs) lastMachine = { at, reading: readMachine() };
  return lastMachine.reading;
}

let writing: Promise<void> = Promise.resolve();

export function recordSlow(slow: Slow, file = slowLog()): Promise<void> {
  const at = new Date();
  writing = writing.then(async () => {
    const machine = await machineNow().catch(() => undefined);
    try {
      if ((await stat(file)).size > logCapBytes) await rename(file, `${file}.1`);
    } catch {}
    await appendFile(file, slowLine(slow, machine, at)).catch(() => {});
  });
  return writing;
}

let details: ReturnType<typeof stallDetails> | undefined;

export function watchStalls(bundle: string, build?: string): () => void {
  const commands = new CommandWindow();
  const restore = observeSyncCommands(bundle, commands);
  let map: Awaited<ReturnType<typeof commandSourceMap>>;
  void commandSourceMap(bundle).then(loaded => { map = loaded; });
  const mine = details = stallDetails();
  let stalled: number | undefined;
  const check = stallWatcher(() => performance.now(), stallOverMs, ms => { stalled = ms; });
  const timer = setInterval(() => {
    check(stallCheckMs);
    const detail = mine.next();
    if (stalled !== undefined) {
      const slow = { what: "stall" as const, ms: stalled, build, syncCommands: commands.report(map) };
      setTimeout(() => void recordSlow({ ...slow, detail: detail() }), collectionReportMs).unref();
      stalled = undefined;
    }
    commands.clear();
  }, stallCheckMs).unref();
  return () => {
    clearInterval(timer);
    mine.stop();
    if (details === mine) details = undefined;
    restore();
  };
}

let phases: Record<string, number> | undefined;
let phaseStarted = 0;

export function phase(name: string): void {
  if (!phases) return;
  const now = performance.now();
  phases[name] = (phases[name] ?? 0) + Math.round(now - phaseStarted);
  phaseStarted = now;
}

export function timed<A extends unknown[], R>(job: string, fn: (...args: A) => R): (...args: A) => R {
  return (...args: A) => {
    const outer = { phases, phaseStarted };
    const started = performance.now();
    phases = {};
    phaseStarted = started;
    try {
      return fn(...args);
    } finally {
      const ms = Math.round(performance.now() - started);
      details?.job(job, ms);
      const seen = phases;
      phases = outer.phases;
      phaseStarted = outer.phaseStarted;
      if (ms > stallOverMs) void recordSlow({ what: "busy", job, ms, ...(Object.keys(seen).length ? { phases: seen } : {}) });
    }
  };
}

export function slowHostChanges(slow: readonly SlowHost[], known: Set<string>): { slowed: SlowHost[]; recovered: string[] } {
  const now = new Set(slow.map(host => host.place));
  const slowed = slow.filter(host => !known.has(host.place));
  const recovered = [...known].filter(place => !now.has(place));
  known.clear();
  for (const place of now) known.add(place);
  return { slowed, recovered };
}
