import { host } from "./host.ts";
import type { LaunchAttempt, Session, ExpectedHandoff, HandoffRun, FirstLaunchRun, StartingRun, WorkflowStart } from "passe/plugin-api";
import { harness, snapshot } from "./workflow.ts";
import * as runs from "./workflow-run.ts";

export function workflowStart(name: string): WorkflowStart {
  const workflow = snapshot(name);
  const first = workflow.phases[0];
  const requires = workflow.settings.requires;
  return {
    name: workflow.name,
    first: { agent: harness(first), model: first.model, effort: first.effort },
    requiresText: !!requires,
    admits: async (text) => requires && !(await host.fit(requires, text))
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

export function handoffRun(source: Session, advance: boolean, expected?: ExpectedHandoff): HandoffRun | undefined {
  const found = expected ? runs.read(expected.round) : runs.forSession(source);
  if (expected && (!found || found.status === "completed")) throw new Error("The workflow has already moved on.");
  if (!found || found.status === "completed") return undefined;
  const release = runs.lock(found);
  try {
    const run = runs.read(found.round)!;
    if (expected && (run.status !== "running" || run.pending || run.retiring || run.index !== expected.index || !runs.matches(source, run.owner) || !runs.completed(run))) throw new Error("The workflow is no longer ready for that handoff.");
    if (run.status !== "running" && run.status !== "routing") throw new Error(run.why ?? `workflow is ${run.status}.`);
    if (run.owner && !runs.matches(source, run.owner)) throw new Error("the source is not this workflow's current session.");
    const advancing = advance || (run.status === "running" && runs.completed(run));
    return {
      round: run.round, log: run.log, advancing, release,
      agent: () => runs.configuration(run, runs.handoffIndex(run, advancing)).agent,
      launch(cwd, message, chosen) {
        const pending = runs.prepare(run, source, cwd, advancing, message, chosen);
        return { ...runs.successor(run, pending), prompt: pending.prompt, launchId: pending.id };
      },
      targeted: pane => runs.targeted(run, pane),
      ready: session => runs.ready(run, session),
      failed: (why, beforeLaunch) => {
        if (run.status !== "completed") runs.block(run, why, beforeLaunch && !run.pending);
      },
      settled: afterTurn => runs.settled(run, source, afterTurn),
      retired: () => forgetRetired(run, source),
    };
  } catch (e) {
    release();
    throw e;
  }
}

export function forgetRetired(run: runs.Run, source: runs.Identity): void {
  let release: (() => void) | undefined;
  try {
    release = runs.lock(run);
    const current = runs.read(run.round);
    if (current?.retiring && runs.matches(source, current.retiring)) runs.retired(current);
  } catch {}
  finally { release?.(); }
}

export function waitingForFirstLaunch(run: runs.Run, attempt: LaunchAttempt): boolean {
  const p = run.pending;
  return run.round === attempt.round && run.status === "blocked" && run.index === 0 && !run.completed.length && !!p && p.index === 0 &&
    !!attempt.expo && !p.ready && p.target === attempt.pane && p.cwd === attempt.cwd && runs.matches(attempt.expo, p.source) && runs.matches(attempt.expo, run.owner);
}
