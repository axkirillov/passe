import { dismissBlocked, workflowActivityUpdates } from "./blocked-workflows.ts";
import { checkWorkflow, probeWith } from "./config-check.ts";
import { canRetire, finishPhase, retryRun, tickRuns, type Runtime } from "./lifecycle.ts";
import { withWorkflows } from "./line-workflows.ts";
import { reloadModels } from "./model-config.ts";
import { relayPath } from "./relay-bin.ts";
import { blank, entries, fileOf, rename, revision, revisions, save, text } from "./workflow.ts";
import { runs } from "./workflow-run.ts";
import { taskHome } from "./paths.ts";
import { firstLaunchRun, handoffRun, startingRun, workflowStart } from "./workflow-launch.ts";
import { noWorkflows, workflowsInUse } from "./workflows-use.ts";
import type { FirstLaunchRun, StartingRun, WorkflowEngine, WorkflowStart, WorkflowsApi } from "./workflows-api.ts";

export function workflowEngine(env: () => NodeJS.ProcessEnv = () => ({ ...process.env, PATH: relayPath() }), io?: Runtime): WorkflowEngine {
  return {
    handoff: handoffRun,
    canRetire,
    tick: input => tickRuns(input.sessions, io, input.current, input.candidates, input.sessionsReadAt, input.transitions),
    endPhase: (source, note, next) => finishPhase(source, note, next, io),
    start: (name) => workflowStart(name),
    starting: (round) => startingRun(round),
    firstLaunch: (round) => firstLaunchRun(round),
    entries: () => {
      reloadModels();
      return entries();
    },
    runs: () => runs(),
    withWorkflows: (line, known) => withWorkflows(line, known),
    activityUpdates: (input, reported, shown) =>
      workflowActivityUpdates(input.runs, input.launches, reported, input.first, shown, input.replacements, input.resumable),
    dismiss: (block) => dismissBlocked(block),
    retry: (round, target) => retryRun(round, io, target),
    text: (name) => text(name),
    fileOf: (name) => fileOf(name),
    blank: () => blank(),
    check: (body, saved) => {
      reloadModels();
      return checkWorkflow(body, saved, probeWith(env()));
    },
    save: (name, body) => {
      const saved = save(name, body);
      return saved.ok ? { ok: true } : saved;
    },
    rename: (from, to) => rename(from, to),
    revisions: (name) => revisions(name),
    revision: (name, at) => revision(name, at),
  };
}

export function workflowsApi(parts: Partial<Omit<WorkflowsApi, "taskHome" | "engine">> & { env?: () => NodeJS.ProcessEnv; io?: Runtime } = {}): WorkflowsApi {
  const { env, io, ...rest } = parts;
  return {
    taskHome: taskHome(),
    engine: workflowEngine(env, io),
    shown: (path) => path,
    post: () => {},
    refresh: () => {},
    resume: async () => ({ ok: false, why: "only the passe window can resume a workflow." }),
    ...rest,
  };
}

export function startWorkflow(name: string): WorkflowStart {
  const runner = workflowsInUse();
  if (!runner) throw new Error(noWorkflows);
  return runner.workflows.start(name, workflowsApi());
}

export function startingWorkflow(round: string): StartingRun | undefined {
  return workflowsInUse()?.workflows.starting(round, workflowsApi());
}

export function firstLaunchWorkflow(round: string): FirstLaunchRun | undefined {
  return workflowsInUse()?.workflows.firstLaunch(round, workflowsApi());
}
