import type { launchPrefix, machineStateEnv, onMachine, runWords, sessionEnv } from "./machine.ts";
import type { searchPath, taskHome } from "./paths.ts";
import type { unsettingSessionMarkers, withoutSessionMarkers } from "./session-markers.ts";

export type Pane = { target: string; pid?: number; cwd?: string; startedAt?: number; journalTranscript?: string };
export type Reading = { live: Set<string> | undefined; panes: Pane[]; takenAt?: number };
export type Sent = { ok: true } | { ok: false; why: string; uncertain?: true };
export type Respawned = { ok: true; address: string } | { ok: false; why: string };
export type Runner = (args: string[], cwd?: string) => string;
export type Runners = Record<string, Runner | undefined>;

export type Launch = { session: string; window: string; cwd: string; env: Record<string, string>; command: string; alongside: boolean; sized: boolean };
export type Multiplexer = {
  hasSession(name: string): boolean;
  launch(launch: Launch): string;
  tag(address: string, name: string, value: string): void;
  paneExists(address: string): boolean;
  panePid(address: string): number | undefined;
  screen(address: string): string;
  bringForward(from: string, to: string): void;
  closePane(address: string): void;
  closeSession(name: string): void;
  windowPane(session: string, window: string): string;
};

export type GuestBoot = { machineId: string; bootId: string };
export type LaunchTrace = { stage?: string; exitCode?: number; signal?: string; error?: string };
export type HostState = {
  guestBoot?: GuestBoot;
  phase: "unknown-run" | "started" | "ready" | "stopping" | "ended" | "launch-error" | "outcome-unknown";
  pid?: number; ready?: boolean; exitCode?: number; signal?: number | null; reason?: string; stop?: string;
  launch?: LaunchTrace;
};
export type HostSupport = { state: "current" } | { state: "outdated"; why: string } | { state: "unreachable"; why: string };
export type HostUpdate = { ok: true } | { ok: false; why: string };
export type HostScreen = { cols: number; rows: number; ansi: string };
export type HostEvent = { seq: number; type: "snapshot" | "state" | "screen"; screen?: HostScreen; state?: HostState };
export type Viewer = { close(): void; input(data: string): void; resize(cols: number, rows: number): void };
export type RunAdapter = {
  kind: "run";
  sendMessage?(address: string, text: string): Promise<Sent>;
  allocate(cwd: string): string;
  inspect(address: string): HostState;
  inspectAsync?(address: string, signal: AbortSignal): Promise<HostState>;
  sealLaunch?(address: string): HostState;
  launch(address: string, cwd: string, argv: string[], env: Record<string, string>): HostState;
  stop(address: string): boolean;
  attach(address: string, event: (e: HostEvent) => void, disconnected: (note: string) => void): Viewer;
  hostSupport?(machine: string): Promise<HostSupport>;
  updateHost?(machine: string, source: string, release: string): Promise<HostUpdate>;
};
export type Paste = { steps: string[][]; run: Runner; runLater: (args: string[]) => Promise<string> };
export type PaneAdapter = {
  kind: "pane";
  guest: boolean;
  panes(run?: Runner): Multiplexer;
  session(address: string): string;
  focus(address: string): void;
  stop(address: string): boolean;
  respawn(address: string, command: string, cwd: string): Respawned;
  read(): Reading | undefined;
  readAsync(signal?: AbortSignal): Promise<Reading | undefined>;
  paste(address: string, file: string, text: string): Paste;
};
export type Adapter = PaneAdapter | RunAdapter;
export type AdapterContext = {
  searchPath: typeof searchPath; taskHome: typeof taskHome; onMachine: typeof onMachine; runWords: typeof runWords;
  sessionEnv: typeof sessionEnv; machineStateEnv: typeof machineStateEnv; launchPrefix: typeof launchPrefix;
  withoutSessionMarkers: typeof withoutSessionMarkers; unsettingSessionMarkers: typeof unsettingSessionMarkers;
  forgetPanes(): void; quote(word: string): string;
};
export type MultiplexerPlugin = { version: 1; id: string; create(context: AdapterContext): Adapter };
