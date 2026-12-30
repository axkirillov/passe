import { PerformanceObserver, performance } from "node:perf_hooks";

type Usage = { cpuMs: number; majorFaults: number };
type Collection = { startedAt: number; ms: number };
export type StallDetail = { cpuMs: number; majorFaults: number; gcMs: number; jobs?: Record<string, number> };

const keptCollections = 500;

export function overlapMs(collections: readonly Collection[], from: number, to: number): number {
  return Math.round(collections.reduce((sum, one) => sum + Math.max(0, Math.min(to, one.startedAt + one.ms) - Math.max(from, one.startedAt)), 0));
}

function usage(): Usage {
  const { user, system } = process.threadCpuUsage();
  return { cpuMs: (user + system) / 1000, majorFaults: process.resourceUsage().majorPageFault };
}

export function stallDetails() {
  const collections: Collection[] = [];
  const observer = new PerformanceObserver(list => {
    for (const { startTime, duration } of list.getEntries()) collections.push({ startedAt: startTime, ms: duration });
    collections.splice(0, collections.length - keptCollections);
  });
  observer.observe({ entryTypes: ["gc"] });
  let jobs = new Map<string, number>();
  let last = usage();
  let lastAt = performance.now();
  return {
    job(name: string, ms: number) {
      jobs.set(name, (jobs.get(name) ?? 0) + ms);
    },
    next(): () => StallDetail {
      const now = usage();
      const at = performance.now();
      const from = lastAt;
      const cpuMs = Math.round(now.cpuMs - last.cpuMs);
      const majorFaults = now.majorFaults - last.majorFaults;
      const ran = Object.fromEntries([...jobs].map(([name, ms]) => [name, Math.round(ms)]));
      last = now;
      lastAt = at;
      jobs = new Map();
      return () => ({ cpuMs, majorFaults, gcMs: overlapMs(collections, from, at), ...(Object.keys(ran).length ? { jobs: ran } : {}) });
    },
    stop() { observer.disconnect(); },
  };
}
