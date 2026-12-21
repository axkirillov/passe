import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import type { Block } from "../../src/blocked-workflows.ts";
import type { PluginCli, PluginCliApi } from "passe/plugin-api";
import type { PluginWorkflows, WorkflowsApi } from "../../src/workflows-api.ts";

const phaseUsage = "usage: passe phase done --message <file.md> [--next <phase>] — --next reopens an earlier phase or skips to a later one.";
const retryUsage = "usage: passe workflow retry <task id> — retry a blocked phase handoff that did not start or become ready.";

const reported = new Map<string, Block>();
const resuming = new Set<string>();

export const workflows: PluginWorkflows = {
  list: (passe) => passe.engine.entries(),
  start: (name, passe) => passe.engine.start(name),
  starting: (round, passe) => passe.engine.starting(round),
  firstLaunch: (round, passe) => passe.engine.firstLaunch(round),
  handoff: (source, advance, expected, passe) => passe.engine.handoff(source, advance, expected),
  canRetire: (round, source, target, passe) => passe.engine.canRetire(round, source, target),
  tick: (input, passe) => passe.engine.tick(input),
  endPhase: (source, note, next, passe) => passe.engine.endPhase(source, note, next),
  retry: (round, target, passe) => passe.engine.retry(round, target),
  line: (line, runs, passe) => passe.engine.withWorkflows(line, runs),
  activity: (input, passe) => passe.engine.activityUpdates(input, reported, passe.shown),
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
    passe.engine.dismiss(block);
    return true;
  },
  reset: () => reported.clear(),
  settings: {
    says: "New tasks use the saved workflow.",
    path: (name, passe) => passe.engine.fileOf(name) ?? "",
    read: (name, passe) => passe.engine.text(name),
    blank: (passe) => passe.engine.blank(),
    check: (body, saved, passe) => passe.engine.check(body, saved),
    save: (name, body, passe) => passe.engine.save(name, body),
    rename: (from, to, passe) => passe.engine.rename(from, to),
    revisions: (name, passe) => passe.engine.revisions(name),
    revision: (name, at, passe) => passe.engine.revision(name, at),
  },
};

function retry(id: string, block: Block, passe: WorkflowsApi): void {
  const { round, target, detail } = block;
  const retried = passe.engine.retry(round, target);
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
    if (args[0] !== "retry" || args.length !== 2 || args[1]!.startsWith("-")) throw new Error(retryUsage);
    const retried = await commandsOf(passe).retryTask(args[1]!);
    if (!retried.ok) throw new Error(retried.why);
    console.log(`passe: ${retried.note}`);
    return 0;
  },
};

export const cli = [phase, workflow];
