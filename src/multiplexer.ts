import { readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

import { taskHome } from "./paths.ts";
import type { Multiplexer, Respawned, Runners } from "./plugin-api.ts";
import { adapterFor, adapters, addressBackend } from "./multiplexer-plugins.ts";

export type { PaneLaunch as Launch, Multiplexer, Runners } from "./plugin-api.ts";
export type Backend = string;
export { addressBackend as backendOf };

export function configFile(): string {
  return join(taskHome(), "config.json");
}

export function chosen(file = configFile(), env: NodeJS.ProcessEnv = process.env): Backend {
  const select = (value: unknown, source: string) => {
    const entries = adapters();
    if (typeof value === "string" && entries.has(value)) return value;
    throw new Error(`${source} must be one of ${[...entries.keys()].map(one => JSON.stringify(one)).join(", ")}, not ${JSON.stringify(value)}. Install the matching multiplexer plugin first.`);
  };
  const first = () => {
    const id = adapters().keys().next().value;
    if (!id) throw new Error('No terminal plugin is loaded. Add passe.use("./plugins/session-host") to init.ts and restart Passe.');
    return id;
  };
  if (env.PASSE_MULTIPLEXER) return select(env.PASSE_MULTIPLEXER, "PASSE_MULTIPLEXER");
  let text: string;
  try { text = readFileSync(file, "utf8"); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return first();
    throw error;
  }
  const picked = (JSON.parse(text) as { multiplexer?: unknown }).multiplexer;
  return picked === undefined ? first() : select(picked, `${file}: "multiplexer"`);
}

export function sessionOf(address: string): string {
  const adapter = adapterFor(addressBackend(address));
  return adapter.kind === "run" ? address : adapter.session(address);
}

export function sessionNameFor(cwd: string): string {
  return `${basename(dirname(cwd))}-${basename(cwd)}`;
}

export function multiplexer(backend: Backend, runners: Runners = {}): Multiplexer {
  const adapter = adapterFor(backend);
  if (adapter.kind !== "pane") throw new Error(`${backend} requires an exact run address, not a multiplexer session name.`);
  return adapter.panes(runners[backend]);
}

export function focus(address: string, attach: (address: string) => void): void {
  const adapter = adapterFor(addressBackend(address));
  if (adapter.kind === "run") attach(address);
  else adapter.focus(address);
}

export function respawn(address: string, command: string, cwd: string): Respawned {
  const adapter = adapterFor(addressBackend(address));
  return adapter.kind === "run" ? { ok: false, why: "A hosted run cannot be respawned. Use handoff for a new run." } : adapter.respawn(address, command, cwd);
}

export function killSession(address: string): boolean {
  try { return adapterFor(addressBackend(address)).stop(address); } catch { return false; }
}
