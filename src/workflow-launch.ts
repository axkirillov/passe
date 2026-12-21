import { fit } from "./condition.ts";
import { waitingForFirstLaunch } from "./first-launch.ts";
import { harness, snapshot } from "./workflow.ts";
import * as runs from "./workflow-run.ts";
import type { FirstLaunchRun, StartingRun, WorkflowStart } from "./workflows-api.ts";

export function workflowStart(name: string): WorkflowStart {
  const workflow = snapshot(name);
  const first = workflow.phases[0];
  const requires = workflow.settings.requires;
  return {
    name: workflow.name,
    first: { agent: harness(first), model: first.model, effort: first.effort },
    requiresText: !!requires,
    admits: async (text) => requires && !(await fit(requires, text))
      ? `the ${workflow.name} workflow requires a task that fits its requires setting.`
      : undefined,
    create: (round, log) => { runs.create(round, log, workflow); },
  };
}

export function startingRun(round: string): StartingRun | undefined {
  const run = runs.read(round);
  if (!run) return undefined;
  return {
    routed: (expo) => runs.routed(round, expo),
    failed: (why) => runs.block(run, why),
  };
}

export function firstLaunchRun(round: string): FirstLaunchRun | undefined {
  const run = runs.read(round);
  if (!run) return undefined;
  return {
    log: run.log,
    admit(expo) {
      if (run.status !== "routing") return run.why ?? `workflow is ${run.status}.`;
      run.owner = expo;
      return undefined;
    },
    agent: () => runs.configuration(run, 0).agent,
    waitingFor: (attempt) => waitingForFirstLaunch(run, attempt),
    launch(expo, cwd, message) {
      const pending = run.pending ?? runs.prepare(run, expo, cwd, false, message);
      const { agent, flags } = runs.successor(run, pending);
      return { agent, flags, prompt: pending.prompt, launchId: run.pending?.id };
    },
    targeted: (pane) => runs.targeted(run, pane),
    failed: (why) => runs.block(run, why),
    ready: (session) => runs.ready(run, session),
    settled: () => runs.settled(run),
    ended: () => runs.skipAllPhases(run),
  };
}
