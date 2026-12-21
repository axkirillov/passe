import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { PluginWorkflows } from "passe/plugin-api";
import * as workflow from "./workflow-run.ts";
import { exitedOwner, inventory, replaces } from "./inventory.ts";
import { settingsOf } from "./workflow.ts";
import { waitingForFirstLaunch } from "./workflow-launch.ts";

async function lockPhase(run: workflow.Run) {
  const until = Date.now() + 3000;
  for (;;) {
    try { return workflow.lock(run); }
    catch (error) {
      if (Date.now() >= until || !(error instanceof Error && error.message === "a workflow transition is already running.")) throw error;
      await delay(50);
    }
  }
}

function participant(run: workflow.Run, release: () => void) {
  return { release, ready: (session: Parameters<typeof workflow.adopt>[1]) => workflow.adopt(run, session) };
}

export const recovery: Pick<PluginWorkflows<workflow.Run>, "inventory" | "wake" | "woken" | "recover" | "exited" | "retire" | "choose" | "archive" | "history"> = {
  inventory,
  wake(round, from) {
    const found = workflow.read(round);
    if (!found) return;
    const release = workflow.lock(found);
    try {
      const run = workflow.read(round);
      if (!run || run.pending || run.retiring || !workflow.matches(from, run.owner) ||
          !(run.status === "parked" || run.status === "running" || (run.status === "blocked" && run.orphaned))) {
        throw new Error("The workflow is no longer waiting for this session.");
      }
      return participant(run, release);
    } catch (error) { release(); throw error; }
  },
  woken: workflow.handOver,
  async recover(round, from, exited) {
    const found = workflow.read(round);
    if (!found) return;
    const release = await lockPhase(found);
    try {
      const run = workflow.read(round);
      const owns = run && ((!exited && run.status === "running") || (run.status === "blocked" && run.orphaned));
      if (!run || !workflow.matches(from, run.owner) || run.pending || run.retiring || !owns || workflow.completed(run)) {
        throw new Error("Workflow ownership or a phase transition needs review; no session was launched.");
      }
      return participant(run, release);
    } catch (error) { release(); throw error; }
  },
  exited(round, records) {
    const run = workflow.read(round);
    return run && exitedOwner(run, records());
  },
  retire(round, later) {
    const run = workflow.read(round);
    const completed = workflow.read(later);
    if (!run || !completed || !replaces(run, completed) || run.completed.length || run.retiring || workflow.completed(run)) return;
    return {
      stateFile: join(round, "workflow-state.json"),
      waitingFor: attempt => waitingForFirstLaunch(run, attempt),
      ended: () => workflow.skipAllPhases(run),
    };
  },
  choose: workflow.choose,
  archive(session, finish) {
    const settings = finish ? workflow.finishFinal(session) : workflow.finalSettings(session);
    return (settings ?? settingsOf(session.workflow?.name)).keepsHistory;
  },
  history(round) {
    const run = workflow.read(round);
    return run && workflow.progress(run);
  },
};
