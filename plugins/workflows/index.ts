import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import type { PluginCli, PluginCliApi, PluginWorkflows, WorkflowsApi } from "passe/plugin-api";
import { dismissBlocked, workflowActivityUpdates, type Block } from "./blocked-workflows.ts";
import { checkWorkflow, lintWorkflow } from "./check.ts";
import { workflowHints } from "./hints.ts";
import { bind, host } from "./host.ts";
import { withWorkflows } from "./line-workflows.ts";
import { recovery } from "./recovery.ts";
import { canRetire, finishPhase, retryRun, tickRuns } from "./transitions.ts";
import { firstLaunchRun, handoffRun, startingRun, workflowStart } from "./workflow-launch.ts";
import { migrate, definition } from "./layout.ts";
import { lockRound, type Run } from "./workflow-run.ts";
import * as files from "./workflow.ts";

const phaseUsage = "usage: passe phase done --message <file.md> [--next <phase>] — --next reopens an earlier phase or skips to a later one.";
const retryUsage = "usage: passe workflow retry <task id> — retry a blocked phase handoff that did not start or become ready.";

const reported = new Map<string, Block>();
const resuming = new Set<string>();

export const workflows: PluginWorkflows<Run> = {
  ...recovery,
  bind, definition, migrate, lock: lockRound,
  list() {
    host.reloadModels();
    return files.entries();
  },
  start: workflowStart,
  starting: startingRun,
  firstLaunch: firstLaunchRun,
  handoff: handoffRun,
  canRetire: (round, source, target, passe) => canRetire(round, source, target, passe.sessions),
  tick: (input, passe) => tickRuns(input.sessions, passe.sessions, input.current, input.candidates, input.sessionsReadAt, input.transitions),
  endPhase: (source, note, next, passe) => finishPhase(source, note, next, passe.sessions),
  retry: (round, target, passe) => retryRun(round, passe.sessions, target),
  line: (line, runs) => withWorkflows(line, runs),
  activity: (input, passe) => workflowActivityUpdates(input.runs, input.launches, reported, input.first, passe.shown, input.replacements, input.resumable, input.heldAddresses),
  act(id, secondary, record, passe) {
    const block = reported.get(id);
    if (!block) return false;
    if (secondary) return true;
    if (block.retry && record === block.target) retry(id, block, passe);
    else if (block.resume && record === block.resume) void resume(id, block, passe);
    return true;
  },
  dismiss(id, passe) {
    const block = reported.get(id);
    if (!block) return false;
    dismissBlocked(block);
    return true;
  },
  reset: () => reported.clear(),
  settings: {
    says: "New tasks use the saved workflow.",
    path: name => files.fileOf(name) ?? "",
    read: name => files.text(name),
    blank: () => files.blank(),
    check(body, saved, passe) {
      host.reloadModels();
      return checkWorkflow(body, saved, passe.probe);
    },
    lint(body) {
      host.reloadModels();
      return lintWorkflow(body);
    },
    hints() {
      host.reloadModels();
      return workflowHints();
    },
    save: (name, body) => files.save(name, body),
    rename: (from, to) => files.rename(from, to),
    revisions: name => files.revisions(name),
    revision: (name, at) => files.revision(name, at),
  },
};

function retry(id: string, block: Block, passe: WorkflowsApi): void {
  const { round, target, detail } = block;
  const retried = workflows.retry(round, target, passe);
  if (retried.ok) reported.delete(id);
  const successor = id.startsWith("successor:");
  passe.post(retried.ok
    ? { id, state: "success", title: "Workflow retried", target: passe.shown(round), detail: retried.note }
    : { id, state: "attention", title: "Retry failed", target: passe.shown(round), detail: `${retried.why}\n${detail}`,
        error: successor ? id : `workflow-retry:${round}`, action: "Retry", actionRecord: target, exclusiveAction: successor });
  passe.refresh();
}

async function resume(id: string, block: Block, passe: WorkflowsApi): Promise<void> {
  const { round, resume: record, detail } = block;
  if (!record || resuming.has(round)) return;
  resuming.add(round);
  passe.post({ id, state: "running", title: "Resuming workflow", target: passe.shown(round) });
  try {
    const resumed = await passe.resume(round, record);
    if (resumed.ok) reported.delete(id);
    passe.post(resumed.ok
      ? { id, state: "success", title: "Workflow resumed", target: passe.shown(round), detail: "The original conversation continues in the same phase." }
      : { id, state: "attention", title: "Resume failed", target: passe.shown(round), detail: `${resumed.why}\n${detail}`,
          error: `workflow-resume:${round}`, action: "Resume", actionRecord: record, exclusiveAction: true });
  } finally {
    resuming.delete(round);
    passe.refresh();
  }
}

export function phaseArgs(args: string[]): { file: string; next?: string } {
  if (args[0] !== "done") throw new Error(phaseUsage);
  const rest: string[] = [];
  let file: string | undefined;
  for (let i = 1; i < args.length; i++) {
    const token = args[i]!;
    if (token === "--message" || token.startsWith("--message=")) {
      const value = token === "--message" ? args[++i] : token.slice("--message=".length);
      if (!value || file !== undefined) throw new Error(phaseUsage);
      file = value;
    } else rest.push(token);
  }
  if (file === undefined) throw new Error(phaseUsage);
  if (!rest.length) return { file };
  const [token, value] = rest;
  if (token!.startsWith("--next=") && rest.length === 1 && token!.length > "--next=".length) return { file, next: token!.slice("--next=".length) };
  if (token === "--next" && rest.length === 2 && value && !value.startsWith("-")) return { file, next: value };
  throw new Error(phaseUsage);
}

function messageIn(file: string): string {
  const message = readFileSync(resolve(file), "utf8");
  if (!message.trim()) throw new Error(`${file} is empty; say where you stopped and what comes next.`);
  return message;
}

function commandsOf(passe: PluginCliApi) {
  if (!passe.workflows) throw new Error("this passe does not offer workflow commands to plugins; update passe.");
  return passe.workflows;
}

const phase: PluginCli = {
  name: "phase",
  summary: "passe phase done --message <file.md> — end this workflow phase; passe starts the next one",
  async run(args, passe) {
    if (args.length === 1 && args[0] === "--help") { console.log(phaseUsage); return 0; }
    const { file, next } = phaseArgs(args);
    const message = messageIn(file);
    const ended = await commandsOf(passe).endPhase(message, next);
    if (!ended.ok) throw new Error(ended.why);
    if (ended.final) return passe.ask({ kind: "done", message, declinedText: "not yet" });
    console.log(`passe: ${ended.note}`);
    return 0;
  },
};

const workflow: PluginCli = {
  name: "workflow",
  summary: "passe workflow retry <task id> — retry a blocked phase handoff that did not start or become ready",
  async run(args, passe) {
    if (args.length === 1 && args[0] === "--help") { console.log(retryUsage); return 0; }
    if (args[0] !== "retry" || args.length !== 2 || args[1]!.startsWith("-")) throw new Error(retryUsage);
    const retried = await commandsOf(passe).retryTask(args[1]!);
    if (!retried.ok) throw new Error(retried.why);
    console.log(`passe: ${retried.note}`);
    return 0;
  },
};

export const cli = [phase, workflow];
