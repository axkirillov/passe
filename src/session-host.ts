import type { HostEvent, HostState } from "./plugin-api.ts";
import { adapterFor, adapters, addressBackend } from "./multiplexer-plugins.ts";

export type { HostEvent, HostScreen, HostState } from "./plugin-api.ts";
import { hostDetail } from "./host-state.ts";
import { keyedTurns } from "./keyed-turns.ts";
export { hostAddress, hostDetail, hostLive, hostPhaseDetail, hostUnconfirmed } from "./host-state.ts";

export function isHost(address?: string): boolean {
  if (!address || !address.includes("/")) return false;
  const id = addressBackend(address);
  return adapters().get(id)?.kind !== "pane";
}

function provider(id: string) {
  const adapter = adapterFor(id);
  if (adapter.kind !== "run") throw new Error(`${id} does not own individual runs.`);
  return adapter;
}

export function newHostAddress(cwd: string, backend: string): string {
  const address = provider(backend).allocate(cwd);
  if (addressBackend(address) !== backend) throw new Error(`The ${backend} plugin returned another backend's address.`);
  return address;
}

export async function newHostAddressAsync(cwd: string, backend: string): Promise<string> {
  const adapter = provider(backend);
  if (!adapter.allocateAsync) return newHostAddress(cwd, backend);
  const address = await adapter.allocateAsync(cwd);
  if (addressBackend(address) !== backend) throw new Error(`The ${backend} plugin returned another backend's address.`);
  return address;
}

export function inspectHost(address: string): HostState {
  try { return provider(addressBackend(address)).inspect(address); }
  catch (error) { return { phase: "outcome-unknown", reason: (error as Error).message }; }
}

export function canSealHostLaunch(address: string): boolean {
  const adapter = adapters().get(addressBackend(address));
  return adapter?.kind === "run" && !!adapter.sealLaunch;
}

export function sealHostLaunch(address: string): HostState {
  const adapter = provider(addressBackend(address));
  return adapter.sealLaunch ? adapter.sealLaunch(address) : adapter.inspect(address);
}

export function confirmLaunchFailure(address: string): HostState {
  const state = sealHostLaunch(address);
  if (state.phase !== "launch-error" || state.ready || state.pid !== undefined) {
    throw new Error(`${address}: ${hostDetail(state)}. The host did not confirm a failed launch. No replacement was started.`);
  }
  return state;
}

export type SlowHost = { place: string; unanswered: number; ms: number };
export type MachineProblem = { machine: string; detail: string; addresses: string[] };
export type HostInspection = { states: Map<string, HostState>; slow: SlowHost[]; problems: MachineProblem[] };

const lanesPerPlace = 4;

function placeOf(address: string): string {
  const cut = address.lastIndexOf("/");
  return cut > 0 ? address.slice(0, cut) : address;
}

function placeName(place: string): string {
  const name = decodeURIComponent(place.slice(place.lastIndexOf("/") + 1));
  return name === "local" ? "the local machine" : name;
}

export async function inspectHosts(addresses: string[], signal: AbortSignal = new AbortController().signal, budgetMs = 5_000): Promise<HostInspection> {
  signal.throwIfAborted();
  const places = new Map<string, string[]>();
  for (const address of new Set(addresses)) {
    const place = placeOf(address);
    places.set(place, [...places.get(place) ?? [], address]);
  }
  const states = new Map<string, HostState>();
  const slow: SlowHost[] = [];
  const problems: MachineProblem[] = [];
  await Promise.all([...places].map(async ([place, members]) => {
    const began = Date.now();
    const budget = new AbortController();
    const timer = setTimeout(() => budget.abort(new DOMException(`${placeName(place)} did not answer in time`, "TimeoutError")), budgetMs);
    const probe = AbortSignal.any([signal, budget.signal]);
    const next = members.values();
    await Promise.all(Array.from({ length: Math.min(lanesPerPlace, members.length) }, async () => {
      for (const address of next) {
        if (probe.aborted) return;
        let state: HostState;
        try {
          const adapter = provider(addressBackend(address));
          state = adapter.inspectAsync ? await adapter.inspectAsync(address, probe) : adapter.inspect(address);
        } catch (error) {
          state = { phase: "outcome-unknown", reason: error instanceof Error ? error.message : String(error) };
        }
        if (probe.aborted) return;
        states.set(address, state);
      }
    })).finally(() => clearTimeout(timer));
    const detail = members.map(address => states.get(address)?.machineProblem).find(problem => problem !== undefined);
    if (detail !== undefined && !signal.aborted) problems.push({ machine: placeName(place), detail, addresses: members });
    const unanswered = members.filter(address => !states.has(address));
    if (!unanswered.length || signal.aborted) return;
    const name = placeName(place);
    const reason = `${name} did not answer the status check within ${budgetMs / 1000} s`;
    for (const address of unanswered) states.set(address, { phase: "outcome-unknown", reason });
    slow.push({ place: name, unanswered: unanswered.length, ms: Date.now() - began });
  }));
  signal.throwIfAborted();
  return { states, slow, problems };
}

export const launchHost = (address: string, cwd: string, argv: string[], env: Record<string, string>) => provider(addressBackend(address)).launch(address, cwd, argv, env);
const launching = keyedTurns(lanesPerPlace);

export async function launchHostAsync(address: string, cwd: string, argv: string[], env: Record<string, string>): Promise<HostState> {
  const adapter = provider(addressBackend(address));
  if (!adapter.launchAsync) return adapter.launch(address, cwd, argv, env);
  const done = await launching(placeOf(address));
  try { return await adapter.launchAsync(address, cwd, argv, env); }
  finally { done(); }
}

export async function stopHostAsync(address: string): Promise<boolean> {
  const adapter = provider(addressBackend(address));
  return adapter.stopAsync ? adapter.stopAsync(address) : adapter.stop(address);
}

export async function inspectHostAsync(address: string): Promise<HostState> {
  return (await inspectHosts([address])).states.get(address)!;
}

export const stopHost = (address: string) => provider(addressBackend(address)).stop(address);
export const attachHost = (address: string, event: (e: HostEvent) => void, disconnected: (note: string) => void) => provider(addressBackend(address)).attach(address, event, disconnected);
