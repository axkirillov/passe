import type { Line } from "./line.ts";
import type { Plugin } from "./plugins.ts";
import { workflowHost } from "./workflow-host.ts";
import type { PluginWorkflows, Workflow, WorkflowRow as Run, WorkflowsApi } from "./workflows-api.ts";

export type Runner = { plugin: Plugin; workflows: PluginWorkflows };

export const noWorkflows = "no plugin provides workflows. Install one with passe plugin install axkirillov/passe/plugins/workflows.";

const failed = new Map<string, string>();

let using: Runner | undefined;

export function useWorkflows(next: Runner | undefined): void {
  next?.workflows.bind(workflowHost());
  using = next;
}

export function workflowsInUse(): Runner | undefined {
  return using;
}

export function guarded<T>(runner: Runner | undefined, hook: string, fallback: T, call: (workflows: PluginWorkflows) => T): T {
  if (!runner) return fallback;
  try {
    const value = call(runner.workflows);
    failed.delete(hook);
    return value;
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    if (failed.get(hook) !== why) process.stderr.write(`passe: plugin ${runner.plugin.name} workflows.${hook} failed: ${why}\n`);
    failed.set(hook, why);
    return fallback;
  }
}

export function workflowChoices(runner: Runner | undefined, api: WorkflowsApi): Workflow[] {
  return guarded(runner, "list", [], workflows => workflows.list(api))
    .flatMap(entry => !entry.why && entry.phases ? [{ name: entry.name, file: entry.file, phases: entry.phases, ...(entry.suggestWhen ? { suggestWhen: entry.suggestWhen } : {}) }] : []);
}

export function withRunner(runner: Runner | undefined, line: Line, runs: readonly Run[] | undefined, api: WorkflowsApi): Line {
  return guarded(runner, "line", line, workflows => workflows.line(line, runs, api));
}
