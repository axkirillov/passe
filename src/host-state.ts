import type { HostState, LaunchTrace } from "./plugin-api.ts";

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export const hostAddress = (id: string, machine?: string) => `session-host/${machine ? `machine/${encodeURIComponent(machine)}` : "local"}/${id}`;

export function hostLocation(address: string): { id: string; machine?: string } {
  const parts = address.split("/");
  const id = parts.at(-1)!;
  if (parts[0] === "session-host" && uuid.test(id)) {
    if (parts.length === 3 && parts[1] === "local") return { id };
    if (parts.length === 4 && parts[1] === "machine" && parts[2]) {
      const machine = decodeURIComponent(parts[2]);
      if (hostAddress(id, machine) === address) return { id, machine };
    }
  }
  throw new Error("Expected a session-host address with a machine and run UUID.");
}

export function launchTraceDetail(trace?: LaunchTrace): string {
  if (!trace) return "";
  const parts = [];
  if (typeof trace.stage === "string" && /^[a-z-]+$/.test(trace.stage)) parts.push(`last launch stage ${trace.stage}`);
  if (Number.isInteger(trace.exitCode)) parts.push(`worker exit code ${trace.exitCode}`);
  if (typeof trace.signal === "string" && /^SIG[A-Z0-9]+$/.test(trace.signal)) parts.push(`worker signal ${trace.signal}`);
  if (typeof trace.error === "string" && /^(E[A-Z0-9]+|unknown)$/.test(trace.error)) parts.push(`worker spawn error ${trace.error}`);
  return parts.length ? ` (${parts.join(", ")})` : "";
}

export function hostPhaseDetail(state: HostState): string {
  if (state.phase === "ended") return `exited (code ${state.exitCode}, signal ${state.signal ?? "none"})`;
  if (state.phase === "launch-error") return `launch failed: ${state.reason ?? "unknown error"}${launchTraceDetail(state.launch)}`;
  return hostUnconfirmed(state) ? `${state.phase}: ${state.reason ?? "no confirmed exit"}${launchTraceDetail(state.launch)}` : state.phase;
}

export function hostDetail(state: HostState): string {
  const phase = hostPhaseDetail(state);
  const ready = state.ready ? "readiness reported" : "readiness not reported";
  if (state.phase === "ended") return `${ready} · ${phase}`;
  if (state.phase === "started" || state.phase === "ready" || state.phase === "stopping") return `${phase} · ${ready}`;
  return phase;
}

export const hostLive = (s: HostState) => ["started", "ready", "stopping"].includes(s.phase) && Number.isSafeInteger(s.pid) && s.pid! > 0;

export const hostUnconfirmed = ({ phase }: Pick<HostState, "phase">) => phase === "outcome-unknown" || phase === "unknown-run";
