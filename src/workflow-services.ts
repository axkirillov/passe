import { probeWith } from "./config-check.ts";
import { launchApi, type Runtime } from "./lifecycle.ts";
import { relayPath } from "./relay-bin.ts";
import { taskHome } from "./paths.ts";
import { noWorkflows, workflowsInUse } from "./workflows-use.ts";
import type { FirstLaunchRun, StartingRun, WorkflowStart, WorkflowsApi } from "./workflows-api.ts";

export function workflowsApi(parts: Partial<Omit<WorkflowsApi, "taskHome" | "sessions" | "probe">> & { env?: () => NodeJS.ProcessEnv; io?: Runtime } = {}): WorkflowsApi {
  const { env, io, ...rest } = parts;
  return {
    taskHome: taskHome(),
    sessions: launchApi(io),
    get probe() { return probeWith(env?.() ?? { ...process.env, PATH: relayPath() }); },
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
