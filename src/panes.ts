import type { Pane, Reading as ProviderReading } from "./multiplexer-api.ts";
import { adapterFor, paneAdapters, addressBackend } from "./multiplexer-plugins.ts";

export type { Pane };
export type Reading = ProviderReading & { knownBackends?: Set<string> };

type Result = readonly [string, ProviderReading | undefined];
const none: Reading = { live: undefined, panes: [] };
let lastPanes: Reading | undefined;
let serving = false;
let epoch = 0;

function merged(results: Result[]): Reading {
  const panes: Pane[] = [];
  const live = new Set<string>();
  const knownBackends = new Set<string>();
  const times: number[] = [];
  for (const [id, reading] of results) {
    if (!reading) continue;
    panes.push(...reading.panes.filter(pane => addressBackend(pane.target) === id));
    if (!reading.live) continue;
    knownBackends.add(id);
    if (reading.takenAt !== undefined) times.push(reading.takenAt);
    for (const address of reading.live) if (addressBackend(address) === id) live.add(address);
  }
  if (!knownBackends.size) return { live: undefined, panes };
  const takenAt = times.length === knownBackends.size ? Math.min(...times) : undefined;
  return { live, panes, takenAt, knownBackends };
}

export function listed(reading: Pick<Reading, "live" | "knownBackends">, target: string): boolean | undefined {
  if (reading.knownBackends && !reading.knownBackends.has(addressBackend(target))) return undefined;
  return reading.live?.has(target);
}

export function paneSnapshot(): Reading {
  if (serving && lastPanes) return lastPanes;
  const results: Result[] = [];
  for (const [id, adapter] of paneAdapters()) {
    try { results.push([id, adapter.read()]); } catch {}
  }
  return merged(results);
}

export function panes(): Set<string> | undefined {
  return paneSnapshot().live;
}

export function paneDetails(): Pane[] {
  return paneSnapshot().panes;
}

export async function repanes(): Promise<Reading | undefined> {
  const mine = epoch;
  const reading = await paneSnapshotAsync();
  return mine === epoch ? reading : undefined;
}

export async function paneSnapshotAsync(): Promise<Reading> {
  try { return (await readPaneSnapshot()).reading; } catch { return none; }
}

export async function readPaneSnapshot(signal?: AbortSignal): Promise<{ reading: Reading; current: () => boolean }> {
  const mine = epoch;
  const results = await Promise.allSettled(paneAdapters().map(async ([id, adapter]): Promise<Result> => [id, await adapter.readAsync(signal)]));
  const reading = merged(results.flatMap(result => result.status === "fulfilled" ? [result.value] : []));
  const failure = results.find(result => result.status === "rejected");
  if (!reading.live && failure) throw failure.reason;
  return { reading, current: () => mine === epoch && !signal?.aborted };
}

export function servePanes(reading: Reading | undefined): void {
  if (!reading) return;
  lastPanes = reading;
  serving = true;
}

export function paneGone(target: string): boolean | undefined {
  forgetPanes();
  try {
    const adapter = adapterFor(addressBackend(target));
    const live = adapter.kind === "pane" ? adapter.read()?.live : undefined;
    return live && !live.has(target);
  } catch { return undefined; }
}

export function forgetPanes(): void {
  epoch++;
  serving = false;
  lastPanes = undefined;
}
