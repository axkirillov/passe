import { dismissBlocked, workflowActivityUpdates } from "./blocked-workflows.ts";
import { checkWorkflow, probeWith } from "./config-check.ts";
import { retryWorkflow } from "./lifecycle.ts";
import { withWorkflows } from "./line-workflows.ts";
import { reloadModels } from "./model-config.ts";
import { relayPath } from "./relay-bin.ts";
import { blank, entries, fileOf, rename, revision, revisions, save, text } from "./workflow.ts";
import { runs } from "./workflow-run.ts";
import { taskHome } from "./paths.ts";
import type { WorkflowEngine, WorkflowsApi } from "./workflows-api.ts";

export function workflowEngine(env: () => NodeJS.ProcessEnv = () => ({ ...process.env, PATH: relayPath() })): WorkflowEngine {
  return {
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
