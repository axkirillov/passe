import type { ActivityUpdate } from "./activity.ts";
import type { Block } from "./blocked-workflows.ts";
import type { FirstLaunch } from "./first-launch.ts";
import type { Line } from "./line.ts";
import type { Problem } from "./settings-editor-api.ts";
import type { Entry } from "./workflow.ts";
import type { Run } from "./workflow-run.ts";

export type Outcome = { ok: true; note: string } | { ok: false; why: string };
export type PhaseEnd = { ok: true; note: string; final: boolean } | { ok: false; why: string };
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

export type WorkflowEngine = {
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

export type WorkflowCommands = {
  endPhase(message: string, next?: string): Promise<PhaseEnd>;
  retryTask(id: string): Promise<Outcome>;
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
  list(passe: WorkflowsApi): Entry[];
  line(line: Line, runs: readonly Run[] | undefined, passe: WorkflowsApi): Line;
  activity(input: WorkflowActivity, passe: WorkflowsApi): ActivityUpdate[];
  act(id: string, secondary: boolean, record: unknown, passe: WorkflowsApi): boolean;
  dismiss(id: string, passe: WorkflowsApi): boolean;
  reset?(): void;
  settings: WorkflowSettings;
};

const hooks = ["list", "line", "activity", "act", "dismiss"] as const;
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
