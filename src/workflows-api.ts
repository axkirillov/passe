import type { Ticked, WorkflowTransitions } from "./lifecycle.ts";
import type { ActivityUpdate } from "./activity.ts";
import type { Block } from "./blocked-workflows.ts";
import type { FirstLaunch } from "./first-launch.ts";
import type { Line, Session } from "./line.ts";
import type { Entry } from "./workflow.ts";
import type { Identity, Run } from "./workflow-run.ts";
import type { PhaseEnd, SettingsProblem as Problem, WorkflowCommands, WorkflowOutcome as Outcome } from "./plugin-api.ts";

export type { Outcome, PhaseEnd, WorkflowCommands };
export type Renamed = { ok: true; file: string } | { ok: false; why: string };
export type Kept = { ok: true } | { ok: false; why: string };
export type Resumed = Kept;

export type WorkflowActivity = {
  runs: readonly Run[];
  launches: readonly FirstLaunch[];
  first: Map<string, FirstLaunch>;
  replacements?: Record<string, string>;
  resumable?: Record<string, string>;
};

export type Harness = Session["agent"];

export type WorkflowStart = {
  name: string;
  first: { agent: Harness; model?: string; effort?: string };
  requiresText: boolean;
  admits(text: string): Promise<string | undefined>;
  create(round: string, log: string): void;
};

export type StartingRun = {
  routed(expo: Identity): void;
  failed(why: string): void;
};

export type LaunchAttempt = { round: string; cwd: string; pane: string; expo: Identity };

export type FirstLaunchRun = {
  log: string;
  admit(expo: Identity): string | undefined;
  agent(): Harness;
  waitingFor(attempt: LaunchAttempt): boolean;
  launch(expo: Identity, cwd: string, message: string): { agent: Harness; flags: string[]; prompt: string; launchId?: string };
  targeted(pane: string): void;
  failed(why: string): void;
  ready(session: Session): void;
  settled(): void;
  ended(): void;
};

export type ExpectedHandoff = { round: string; index: number };
export type HandoffRun = Pick<FirstLaunchRun, "log" | "targeted" | "ready"> & {
  round: string;
  advancing: boolean;
  agent(): Harness;
  launch(cwd: string, message: string, chosen?: { agent: Harness; flags: string[] }): ReturnType<FirstLaunchRun["launch"]>;
  settled(afterTurn: boolean): void;
  failed(why: string, beforeLaunch: boolean): void;
  retired(): void;
  release(): void;
};

export type WorkflowTick = {
  sessions: Session[];
  current(): boolean;
  candidates?: readonly Run[];
  sessionsReadAt: number;
  transitions?: WorkflowTransitions;
};

export type WorkflowEngine = {
  handoff(source: Session, advance: boolean, expected?: ExpectedHandoff): HandoffRun | undefined;
  canRetire(round: string, source: Identity, target: Session): boolean;
  tick(input: WorkflowTick): Promise<Ticked[]>;
  endPhase(source: Session, note: string, next?: string): Promise<PhaseEnd>;
  start(name: string): WorkflowStart;
  starting(round: string): StartingRun | undefined;
  firstLaunch(round: string): FirstLaunchRun | undefined;
  entries(): Entry[];
  runs(): Run[];
  withWorkflows(line: Line, runs?: readonly Run[]): Line;
  activityUpdates(input: WorkflowActivity, reported: Map<string, Block>, shown: (path: string) => string): ActivityUpdate[];
  dismiss(block: Block): void;
  retry(round: string, target?: string): Outcome;
  text(name: string): { text: string } | { why: string };
  fileOf(name: string): string | undefined;
  blank(): string;
  check(body: string, saved: string | null): Promise<Problem[]>;
  save(name: string, body: string): Kept;
  rename(from: string, to: string): Renamed;
  revisions(name: string): number[];
  revision(name: string, at: unknown): Promise<string>;
};

export type WorkflowsApi = {
  taskHome: string;
  engine: WorkflowEngine;
  shown(path: string): string;
  post(update: ActivityUpdate): void;
  refresh(): void;
  resume(round: string, record: string): Promise<Resumed>;
};

export type WorkflowSettings = {
  says: string;
  path(name: string, passe: WorkflowsApi): string;
  read(name: string, passe: WorkflowsApi): { text: string } | { why: string };
  blank(passe: WorkflowsApi): string;
  check(body: string, saved: string | null, passe: WorkflowsApi): Promise<Problem[]>;
  save(name: string, body: string, passe: WorkflowsApi): Kept;
  rename(from: string, to: string, passe: WorkflowsApi): Renamed;
  revisions(name: string, passe: WorkflowsApi): number[];
  revision(name: string, at: unknown, passe: WorkflowsApi): Promise<string>;
};

export type PluginWorkflows = {
  handoff(source: Session, advance: boolean, expected: ExpectedHandoff | undefined, passe: WorkflowsApi): HandoffRun | undefined;
  canRetire(round: string, source: Identity, target: Session, passe: WorkflowsApi): boolean;
  tick(input: WorkflowTick, passe: WorkflowsApi): Promise<Ticked[]>;
  endPhase(source: Session, note: string, next: string | undefined, passe: WorkflowsApi): Promise<PhaseEnd>;
  retry(round: string, target: string | undefined, passe: WorkflowsApi): Outcome;
  list(passe: WorkflowsApi): Entry[];
  start(name: string, passe: WorkflowsApi): WorkflowStart;
  starting(round: string, passe: WorkflowsApi): StartingRun | undefined;
  firstLaunch(round: string, passe: WorkflowsApi): FirstLaunchRun | undefined;
  line(line: Line, runs: readonly Run[] | undefined, passe: WorkflowsApi): Line;
  activity(input: WorkflowActivity, passe: WorkflowsApi): ActivityUpdate[];
  act(id: string, secondary: boolean, record: unknown, passe: WorkflowsApi): boolean;
  dismiss(id: string, passe: WorkflowsApi): boolean;
  reset?(): void;
  settings: WorkflowSettings;
};

const hooks = ["list", "start", "starting", "firstLaunch", "handoff", "canRetire", "tick", "endPhase", "retry", "line", "activity", "act", "dismiss"] as const;
const settingsHooks = ["path", "read", "blank", "check", "save", "rename", "revisions", "revision"] as const;

export function workflowsOf(value: unknown): PluginWorkflows | string | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object") return "workflows must be an object.";
  const record = value as Record<string, unknown>;
  for (const hook of hooks) {
    if (typeof record[hook] !== "function") return `workflows needs a ${hook} function.`;
  }
  if (record.reset !== undefined && typeof record.reset !== "function") return "workflows.reset must be a function.";
  const settings = record.settings as Record<string, unknown> | undefined;
  if (!settings || typeof settings !== "object") return "workflows needs settings.";
  if (typeof settings.says !== "string") return "workflows.settings needs says text.";
  for (const hook of settingsHooks) {
    if (typeof settings[hook] !== "function") return `workflows.settings needs a ${hook} function.`;
  }
  return value as PluginWorkflows;
}
