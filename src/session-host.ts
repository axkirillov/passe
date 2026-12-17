import type { HostEvent, HostState } from "./multiplexer-api.ts";
import { adapterFor, adapters, addressBackend } from "./multiplexer-plugins.ts";

export type { HostEvent, HostScreen, HostState } from "./multiplexer-api.ts";
import { hostDetail } from "../plugins/session-host/multiplexer.ts";
export { hostAddress, hostDetail, hostLive, hostPhaseDetail } from "../plugins/session-host/multiplexer.ts";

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

export async function inspectHosts(addresses: string[], signal: AbortSignal): Promise<Map<string, HostState>> {
  const states = new Map<string, HostState>();
  const unique = new Set(addresses);
  const next = unique.values();
  await Promise.all(Array.from({ length: Math.min(4, unique.size) }, async () => {
    for (const address of next) {
      signal.throwIfAborted();
      try {
        const adapter = provider(addressBackend(address));
        const state = adapter.inspectAsync ? await adapter.inspectAsync(address, signal) : adapter.inspect(address);
        states.set(address, state);
      } catch (error) {
        signal.throwIfAborted();
        states.set(address, { phase: "outcome-unknown", reason: error instanceof Error ? error.message : String(error) });
      }
    }
  }));
  signal.throwIfAborted();
  return states;
}

export const launchHost = (address: string, cwd: string, argv: string[], env: Record<string, string>) => provider(addressBackend(address)).launch(address, cwd, argv, env);
export const stopHost = (address: string) => provider(addressBackend(address)).stop(address);
export const attachHost = (address: string, event: (e: HostEvent) => void, disconnected: (note: string) => void) => provider(addressBackend(address)).attach(address, event, disconnected);
