import { dismissBlocked, workflowActivityUpdates } from "./blocked-workflows.ts";
import { checkWorkflow, probeWith } from "./config-check.ts";
import { retryWorkflow } from "./lifecycle.ts";
import { withWorkflows } from "./line-workflows.ts";
import { reloadModels } from "./model-config.ts";
import { relayPath } from "./relay-bin.ts";
import { blank, entries, fileOf, rename, revision, revisions, save, text } from "./workflow.ts";
import { runs } from "./workflow-run.ts";
import { taskHome } from "./paths.ts";
import { firstLaunchRun, startingRun, workflowStart } from "./workflow-launch.ts";
import { noWorkflows, workflowsInUse } from "./workflows-use.ts";
import type { FirstLaunchRun, StartingRun, WorkflowEngine, WorkflowStart, WorkflowsApi } from "./workflows-api.ts";

export function workflowEngine(env: () => NodeJS.ProcessEnv = () => ({ ...process.env, PATH: relayPath() })): WorkflowEngine {
  return {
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
    retry: (round, target) => retryWorkflow(round, undefined, target),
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

export function workflowsApi(parts: Partial<Omit<WorkflowsApi, "taskHome" | "engine">> & { env?: () => NodeJS.ProcessEnv } = {}): WorkflowsApi {
  const { env, ...rest } = parts;
  return {
    taskHome: taskHome(),
    engine: workflowEngine(env),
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
