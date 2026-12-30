import { host } from "./host.ts";
import type { WorkflowSessionRecord as SessionRecord, Session } from "passe/plugin-api";
import { randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { readFile, realpath, stat } from "node:fs/promises";
import { join } from "node:path";

import { wokenOwner } from "./workflow-heir.ts";
import { harness, parse, type Phase, type Snapshot } from "./workflow.ts";

export type Identity = Pick<Session, "pid" | "sessionId" | "address" | "cwd" | "agent">;
export type Choice = { agent: Session["agent"]; flags: string[] };
export type Pending = {
  id: string; source: Identity; index: number; cwd: string; prompt: string;
  target?: string; ready?: boolean; started: number; chosen?: Choice;
};
export type Run = {
  version: 1; id: string; name: string; round: string; log: string;
  harnesses?: string[]; phases: Phase[]; index: number; completed: string[];
  status: "routing" | "running" | "advancing" | "blocked" | "parked" | "completed";
  owner?: Identity; pending?: Pending; why?: string; orphaned?: number; blockedBeforeLaunch?: true;
  retiring?: Identity;
  retireAfterTurn?: true;
  chosen?: Choice & { index: number };
  next?: number; skipped?: string[]; phaseComplete?: true;
};
export type Progress = { name: string; phase: string; status: Run["status"]; why?: string };

export function create(round: string, log: string, workflow: Snapshot): Run {
  host.atomic(join(round, "workflow.yaml"), workflow.text);
  const run: Run = {
    version: 1, id: host.roundIdOf(round), name: workflow.name, round, log,
    harnesses: workflow.phases.map(harness), phases: workflow.phases, index: 0, completed: [], status: "routing",
  };
  mkdirSync(latchDir(run), { recursive: true });
  persist(run);
  return run;
}

export function routed(round: string, expo: Identity): void {
  const run = read(round);
  if (!run) return;
  let release: (() => void) | undefined;
  try { release = lock(run); } catch { return; }
  try {
    const current = read(round)!;
    if (current.status === "routing") { current.owner = expo; persist(current); }
  } finally { release(); }
}

export function read(round: string): Run | undefined {
  return readWithSettings(round)?.run;
}

function readWithSettings(round: string) {
  const file = join(round, "workflow-state.json");
  if (!existsSync(file)) return undefined;
  const run = addressed(JSON.parse(host.readStateText(file)) as Run);
  validateState(run, round, sameFolder(run.round, round));
  return validateDefinition(run, round, host.readStateText(join(round, "workflow.yaml")));
}

export async function readAsync(round: string): Promise<Run | undefined> {
  let text: string;
  try { text = await readFile(join(round, "workflow-state.json"), "utf8"); }
  catch (error) {
    if (["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return undefined;
    throw error;
  }
  const run = addressed(JSON.parse(text) as Run);
  let same = run.round === round;
  if (!same) {
    try { same = await realpath(run.round) === await realpath(round); } catch {}
  }
  validateState(run, round, same);
  return validateDefinition(run, round, await readFile(join(round, "workflow.yaml"), "utf8")).run;
}

function addressed(run: Run): Run {
  for (const who of [run.owner, run.pending?.source]) {
    const old = who as (Identity & { tmux?: string }) | undefined;
    if (old?.tmux !== undefined) {
      old.address ??= old.tmux;
      delete old.tmux;
    }
  }
  return run;
}

function validateState(run: Run, round: string, same: boolean): void {
  if (run.version !== 1 || !same || run.id !== host.roundIdOf(round) || !Array.isArray(run.phases) ||
      (run.harnesses !== undefined && (!Array.isArray(run.harnesses) || run.harnesses.length !== run.phases.length || !run.harnesses.every(host.validHarnessId))) ||
      !Number.isInteger(run.index) || run.index < 0 || run.index >= run.phases.length ||
      (run.next !== undefined && (!Number.isInteger(run.next) || run.next < 0 || run.next >= run.phases.length || run.next === run.index)) ||
      (run.phaseComplete !== undefined && run.phaseComplete !== true) ||
      (run.skipped !== undefined && !Array.isArray(run.skipped)) ||
      !["routing", "running", "advancing", "blocked", "parked", "completed"].includes(run.status)) throw new Error(`invalid workflow state: ${join(round, "workflow-state.json")}`);
}

const parsedDefinitions = new Map<string, { definition: ReturnType<typeof parse>; phases: string }>();
const parsedDefinitionsKept = 256;

function parsedDefinition(text: string) {
  let known = parsedDefinitions.get(text);
  if (!known) {
    if (parsedDefinitions.size >= parsedDefinitionsKept) parsedDefinitions.clear();
    const definition = parse(text, true);
    known = { definition, phases: "why" in definition ? "" : phasesKey(definition.phases) };
    parsedDefinitions.set(text, known);
  }
  return known;
}

function phasesKey(phases: Phase[]): string {
  return JSON.stringify(phases.map(({ name, agent, model, effort, instruction }) => ({ name, agent, model, effort, instruction })));
}

function validateDefinition(run: Run, round: string, text: string) {
  const { definition, phases } = parsedDefinition(text);
  if ("why" in definition || definition.usesAliases || phases !== phasesKey(run.phases)) throw new Error(`workflow snapshot and state disagree: ${join(round, "workflow-state.json")}`);
  return { run, settings: structuredClone(definition.settings) };
}

function ofWorktree(cwd: string): Run | undefined {
  const task = host.taskOf(cwd);
  const id = host.claimed(task) ?? host.roundFor(task);
  return id ? read(host.roundDir(id)) : undefined;
}

export function forSession(source: Session, round?: string): Run | undefined {
  const associated = round ? read(round) : ofWorktree(source.cwd);
  if (round || (associated && (matches(source, associated.owner) || matches(source, associated.pending?.source)))) return associated;
  return runs().find((r) => matches(source, r.owner) || matches(source, r.pending?.source)) ?? associated;
}

export function runs(names: readonly string[] = host.roundIds()): Run[] {
  return names.flatMap((name) => {
    const round = host.roundDir(name);
    try { const run = read(round); return run ? [run] : []; }
    catch (e) {
      return [{ version: 1, id: name, name, round, log: "", phases: [], index: 0, completed: [], status: "blocked", why: message(e) } as Run];
    }
  });
}

export function progress(run: Run): Progress {
  return { name: run.name, phase: run.phases[run.index]?.name ?? "unknown", status: run.status, why: run.why };
}

export function movingTo(run: Run, session: Identity): string | undefined {
  if (run.status === "advancing" && run.pending && matches(session, run.pending.source)) return run.phases[run.pending.index]?.name;
  if (run.status !== "running" || !matches(session, run.owner) || (run.next === undefined && isFinal(run))) return undefined;
  try { return completed(run) ? run.phases[nextIndex(run)].name : undefined; } catch { return undefined; }
}

export function persist(run: Run): void {
  const hosted = [run.owner?.address, run.pending?.target, run.retiring?.address].some(host.isHost);
  host.atomic(join(run.round, "workflow-state.json"), JSON.stringify(run, null, 2) + "\n", hosted || !!run.phaseComplete);
}
export function identity(session: Identity): Identity {
  return { pid: session.pid, sessionId: session.sessionId, address: session.address, cwd: session.cwd, agent: session.agent };
}
export type Owner = Pick<Identity, "sessionId" | "cwd" | "agent" | "address">;
export function repin(run: Run, session: Session): void {
  const current = identity(session);
  if (!run.owner || (run.owner.pid === current.pid && run.owner.address === current.address)) return;
  run.owner = current;
  persist(run);
}
export async function writtenSince(run: Run, since: number): Promise<boolean> {
  try { return (await stat(join(run.round, "workflow-state.json"))).mtimeMs >= since; }
  catch { return false; }
}
export function orphan(run: Run): void {
  run.status = "blocked";
  run.why = "the workflow's current session is missing; no replacement was started.";
  run.orphaned = Date.now();
  persist(run);
}
export type Away = "parked" | "archived" | "binned";
const awayWhy: Record<Away, string> = {
  parked: "the session that owns this workflow is parked; waking it resumes the workflow.",
  archived: "the session that owns this workflow is archived; restoring it resumes the workflow.",
  binned: "the session that owns this workflow is in the bin; restoring it resumes the workflow.",
};
export function park(run: Run, away: Away = "parked"): void {
  run.status = "parked";
  run.why = awayWhy[away];
  delete run.orphaned;
  persist(run);
}
export function woken(run: Run, session: Session): boolean {
  if (run.retiring && matches(session, run.retiring)) return false;
  if (run.status !== "parked" && host.isHost(run.owner?.address)) return matches(session, run.owner);
  return !!run.owner && session.cwd === run.owner.cwd;
}
export function adopt(run: Run, session: Session): void {
  if (run.owner && !matches(session, run.owner) && completed(run)) {
    const message = host.preparedMessage(run.owner);
    if (message && !host.preparedMessage(session)) host.saveMessage(session, message);
  }
  run.owner = identity(session);
  run.status = "running";
  delete run.blockedBeforeLaunch;
  delete run.why;
  delete run.orphaned;
  persist(run);
}
export function handOver(from: Owner, to: Session): boolean {
  const found = ofWorktree(to.cwd);
  if (!found || !matches(from, found.owner)) return false;
  const release = lock(found);
  try {
    const run = read(found.round);
    if (!run || run.pending || !matches(from, run.owner) || !awaitingOwner(run)) return false;
    adopt(run, to);
    return true;
  } finally { release(); }
}
function awaitingOwner(run: Run): boolean {
  return run.status === "running" || run.status === "parked" || (run.status === "blocked" && (!!run.orphaned || !!run.blockedBeforeLaunch));
}
export function latchDir(run: Run): string { return join(host.workflowDir(run.id), run.id); }
export function latch(run: Run, index = run.index): string { return join(latchDir(run), `${run.phases[index].name}.done`); }

export type PhaseEnd = { ok: true; note: string; final: boolean } | { ok: false; why: string };

export function phaseDone(source: Identity, note: string, next?: string): PhaseEnd & { deferred?: true } {
  const found = forSession(source as Session);
  if (!found || found.status !== "running") return { ok: false, why: "this session has no running workflow phase." };
  const release = lock(found);
  try {
    const run = read(found.round);
    if (!run || run.status !== "running") return { ok: false, why: "this session has no running workflow phase." };
    if (!matches(source, run.owner)) return { ok: false, why: "this session is not the workflow's current session." };
    const target = next === undefined ? undefined : run.phases.findIndex((p) => p.name === next);
    if (target === -1) return { ok: false, why: `this workflow has no phase ${next}; its phases are ${run.phases.map((p) => p.name).join(", ")}.` };
    if (target === run.index) return { ok: false, why: `phase ${next} is the current phase; a context handoff (passe handoff --message <file.md>) continues it.` };
    const alreadyDone = completed(run);
    if (!alreadyDone && target === undefined && isFinal(run)) return { ok: true, final: true, note: `phase ${run.phases[run.index].name} is the last; it is done when the user presses Done.` };
    host.saveMessage(source, note);
    if (target !== undefined && target !== run.index + 1) run.next = target;
    else if (alreadyDone && target !== undefined) delete run.next;
    run.phaseComplete = true;
    persist(run);
    publishMarker(run);
    const moving = alreadyDone && target === undefined && run.next !== undefined ? run.next : target;
    if (run.retiring) return { ok: true, final: false, deferred: true, note: `Phase ${run.phases[run.index].name} is done. Passe will continue once the previous session closes and this turn ends. Stop here.` };
    return { ok: true, final: false, note: `phase ${run.phases[run.index].name} ${alreadyDone ? "was already" : "is"} done. ${moveNote(run, moving)} stop here.` };
  } finally { release(); }
}

function isFinal(run: Run, index = run.index): boolean { return index === run.phases.length - 1; }
function nextIndex(run: Run): number { return run.next ?? run.index + 1; }
function moveNote(run: Run, target?: number): string {
  if (target === undefined || target === run.index + 1) return "Passe starts the next phase;";
  const verb = target < run.index ? "reopens" : "skips to";
  return `Passe ${verb} phase ${run.phases[target].name};`;
}

export function advancesOnEnd(source: Identity, next?: string): boolean {
  const run = forSession(source as Session);
  if (!run || run.status !== "running" || !matches(source, run.owner)) return false;
  const target = next === undefined ? undefined : run.phases.findIndex((p) => p.name === next);
  if (target === -1 || target === run.index) return false;
  let alreadyDone = false;
  try { alreadyDone = completed(run); } catch { return false; }
  return alreadyDone || target !== undefined || !isFinal(run);
}

export function finalSettings(source: Session) {
  const run = forSession(source);
  return run && readWithSettings(run.round)?.settings;
}

export function finishFinal(source: Identity, records: () => readonly SessionRecord[] = host.allRecords) {
  const found = forSession(source as Session);
  if (!found) return undefined;
  if (found.status === "completed" || found.status === "routing") return readWithSettings(found.round)?.settings;
  const release = lock(found);
  try {
    const saved = readWithSettings(found.round);
    if (!saved) return undefined;
    const { run, settings } = saved;
    if (run.status === "completed" || run.status === "routing" || !ownsOrInherits(source as Session, run.owner, records)) return settings;
    run.phaseComplete = true;
    completeRun(run);
    publishMarker(run);
    return settings;
  } finally { release(); }
}

function ownsOrInherits(source: Session, owner: Owner | undefined, records: () => readonly SessionRecord[]): boolean {
  return matches(source, owner) || (source.recordId !== undefined && wokenOwner(owner, [source], records()) === source);
}

export function skipAllPhases(run: Run): void {
  if (run.status !== "blocked" || run.index !== 0 || run.pending?.index !== 0 || run.pending.ready || run.completed.length) {
    throw new Error("The workflow is no longer waiting for its first phase.");
  }
  delete run.owner;
  delete run.blockedBeforeLaunch;
  completeRun(run, 0);
}

function completeRun(run: Run, skipFrom = run.index + 1): void {
  const remaining = run.phases.slice(skipFrom).map((p) => p.name);
  if (remaining.length) run.skipped = [...new Set([...(run.skipped ?? []), ...remaining])];
  run.completed = run.phases.map((p) => p.name).filter((name) => !run.skipped?.includes(name));
  delete run.pending;
  delete run.next;
  delete run.why;
  delete run.orphaned;
  delete run.retiring;
  delete run.retireAfterTurn;
  run.status = "completed";
  persist(run);
}

function publishMarker(run: Run): void {
  try {
    mkdirSync(latchDir(run), { recursive: true });
    writeFileSync(latch(run), "", { flag: "wx" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") process.stderr.write(`passe: could not mirror completion for ${run.id}: ${error}\n`);
  }
}

export function completed(run: Run): boolean {
  if (run.phaseComplete) return true;
  let stat;
  try { stat = lstatSync(latch(run)); }
  catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return false; throw e; }
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`completion must be a regular file: ${latch(run)}`);
  return true;
}

export function instruction(run: Run, index: number): string {
  const ending = isFinal(run, index)
    ? [
      "When this phase's stated goal is met, record the result and verification in the log, write why the task is done into a markdown file, then run `passe phase done --message <file.md>` in the background, as your final action.",
      "Do not run it while blocked or while required work remains. It asks the user to confirm the task is done. If they press Done, passe finishes the workflow; if they answer Not yet, their reply comes back to you, so carry on.",
    ]
    : [
      "When this phase's stated goal is met, record the result and verification in the log, write a short message for the next phase's session to a markdown file, then run `passe phase done --message <file.md>` as your final action.",
      "Do not run it while blocked or while required work remains. Stop working after running it. Passe will hand off automatically; do not start another agent or perform the next phase yourself.",
      "If the task is already finished and no later phases are needed, write why it is done into a markdown file and run `passe task done --message <file.md>` in the background instead.",
    ];
  const decision = "Deciding that the phase's goal is met, and which phase comes next, is your job, not the user's. Do not ask the user whether to close the phase or move on; when the goal is met, run `passe phase done`.";
  const others = run.phases.filter((_, i) => i !== index).map((p) => p.name).join(", ");
  const moving = `To go back to an earlier phase or past a later one instead of ${isFinal(run, index) ? "ending the task" : "starting the next phase"}, add \`--next <phase>\` to \`passe phase done\`, naming one of: ${others}. A reopened phase and every phase after it run again in order; the phases skipped over are recorded as skipped. Say why in the message.`;
  return [
    `Workflow ${run.name}, phase ${index + 1}/${run.phases.length}: ${run.phases[index].name}.`,
    run.phases[index].instruction,
    ...ending,
    decision,
    moving,
    "A context handoff (`passe handoff --message <file.md>`) continues this phase with the same log; it does not complete the phase.",
  ].join("\n\n");
}

export function handoffIndex(run: Run, advance: boolean): number {
  return run.status === "routing" ? 0 : advance ? nextIndex(run) : run.index;
}

export function prepare(run: Run, source: Identity, cwd: string, advance: boolean, basePrompt: string, chosen?: Choice): Pending {
  if (run.status !== "routing" && run.status !== "running") throw new Error(run.why ?? `workflow is ${run.status}.`);
  if (!matches(source, run.owner)) throw new Error("the source is not this workflow's current session.");
  const index = handoffIndex(run, advance);
  if (advance && (run.status !== "running" || !completed(run))) throw new Error("the current phase has not completed.");
  if (index >= run.phases.length) throw new Error("there is no next phase.");
  if ((run.status === "routing" || (advance && index > run.index)) && present(latch(run, index))) throw new Error(`a future phase already has a completion file: ${latch(run, index)}`);
  const pending: Pending = {
    id: randomUUID(), source: identity(source), index, cwd,
    prompt: `${basePrompt}\n\n${instruction(run, index)}`, started: Date.now(),
    ...(chosen && !advance ? { chosen } : {}),
  };
  if (!run.harnesses) {
    if (run.chosen) run.chosen = { ...savedChoice(run, run.chosen), index: run.chosen.index };
    run.harnesses = run.phases.map(phase => migratedHarness(harness(phase), phase.model));
  }
  run.pending = pending;
  run.status = "advancing";
  delete run.why;
  delete run.orphaned;
  persist(run);
  return pending;
}

export function targeted(run: Run, pane: string): void {
  if (!run.pending) throw new Error("no workflow handoff is pending.");
  run.pending.target = pane;
  persist(run);
}

export function ready(run: Run, session: Session): void {
  const p = run.pending;
  if (!p || p.target !== session.address || session.cwd !== p.cwd || session.agent !== successor(run, p).agent) throw new Error("the workflow successor does not match its pending handoff.");
  if (p.index > run.index) {
    if (!run.completed.includes(run.phases[run.index].name)) run.completed.push(run.phases[run.index].name);
    const passed = run.phases.slice(run.index + 1, p.index).map((phase) => phase.name);
    if (passed.length) run.skipped = [...new Set([...(run.skipped ?? []), ...passed])];
  } else if (p.index < run.index) {
    const reopened = run.phases.slice(p.index, run.index + 1).map((phase) => phase.name);
    for (let i = p.index; i <= run.index; i++) rmSync(latch(run, i), { force: true });
    run.completed = run.completed.filter((name) => !reopened.includes(name));
    run.skipped = (run.skipped ?? []).filter((name) => !reopened.includes(name));
  }
  if (!run.skipped?.length) delete run.skipped;
  delete run.next;
  if (run.index !== p.index) delete run.phaseComplete;
  run.index = p.index;
  run.owner = identity(session);
  if (p.chosen) run.chosen = { ...p.chosen, index: p.index };
  else if (run.chosen?.index !== p.index) delete run.chosen;
  p.ready = true;
  run.status = "advancing";
  delete run.why;
  delete run.orphaned;
  persist(run);
}

export function settled(run: Run, leftOpen?: Identity, afterTurn = false): void {
  if (!run.pending?.ready) throw new Error("the successor has not been committed.");
  delete run.pending;
  delete run.why;
  delete run.orphaned;
  delete run.retireAfterTurn;
  if (leftOpen) run.retiring = identity(leftOpen);
  if (leftOpen && afterTurn) run.retireAfterTurn = true;
  run.status = "running";
  persist(run);
}

export function turnEnded(run: Run): void {
  delete run.retireAfterTurn;
  persist(run);
}

export function retired(run: Run): void {
  delete run.retiring;
  delete run.retireAfterTurn;
  persist(run);
}

export function finish(run: Run): void {
  if (run.status !== "running" || run.index !== run.phases.length - 1 || run.next !== undefined || !completed(run)) throw new Error("the final phase has not completed.");
  run.status = "completed";
  run.completed = run.phases.map((p) => p.name).filter((name) => !run.skipped?.includes(name));
  persist(run);
}
export function abandon(run: Run): void {
  delete run.pending;
  persist(run);
}
export function retryPhaseBeforeLaunch(run: Run): string | undefined {
  if (run.status !== "blocked" || !run.owner?.address || run.pending || run.retiring || run.orphaned !== undefined) return undefined;
  if (!run.blockedBeforeLaunch && run.why !== "a session must start at the worktree root, not a subdirectory.") return undefined;
  const next = run.phases[nextIndex(run)];
  try { return next && completed(run) ? next.name : undefined; } catch { return undefined; }
}
export function block(run: Run, why: string, beforeLaunch = false): void {
  run.status = "blocked";
  run.blockedBeforeLaunch = beforeLaunch || undefined;
  run.why = why;
  delete run.orphaned;
  persist(run);
}
export function configuration(run: Run, index = run.index): Choice {
  if (run.chosen?.index === index) return savedChoice(run, run.chosen);
  const phase = run.phases[index];
  const agent = run.harnesses?.[index] ?? migratedHarness(harness(phase), phase.model);
  const plugin = host.requireProfile(agent);
  if (!new RegExp(plugin.pattern).test(phase.model) || !plugin.efforts.includes(phase.effort)) throw new Error(`The saved phase ${phase.name} is incompatible with ${agent}.`);
  return { agent, flags: ["--model", phase.model, plugin.effortFlag, phase.effort] };
}

function migratedHarness(agent: string, spec?: string) {
  const available = host.models.filter(model => model.spec === spec);
  if (available.length !== 1) return agent;
  const target = available[0].agent;
  return host.harnesses().get(target)?.legacyAgent === agent ? target : agent;
}

function savedChoice(run: Run, choice: Choice): Choice {
  const agent = run.harnesses ? choice.agent : migratedHarness(choice.agent, host.flagValue(choice.flags, "--model"));
  return { agent, flags: host.resumeFlags(agent, choice.flags) };
}

export function successor(run: Run, pending: Pending): Choice {
  if (!run.harnesses && pending.target) {
    const chosen = pending.chosen ?? (run.chosen?.index === pending.index ? run.chosen : undefined);
    if (chosen) return chosen;
    const phase = run.phases[pending.index];
    const agent = harness(phase);
    const plugin = host.harnesses().get(agent);
    return { agent, flags: plugin ? ["--model", phase.model, plugin.model.effortFlag, phase.effort] : [] };
  }
  return pending.chosen ? savedChoice(run, pending.chosen) : configuration(run, pending.index);
}
export function choose(session: Session, chosen: Choice): void {
  const found = forSession(session);
  if (!found || !matches(session, found.owner)) return;
  const release = lock(found);
  try {
    const run = read(found.round)!;
    if (run.status !== "running" || !matches(session, run.owner)) return;
    run.chosen = { ...chosen, index: run.index };
    persist(run);
  } finally { release(); }
}

export function lockRound(round: string): () => void { return host.lockFolder(round, "workflow.lock", "a workflow transition"); }
export function lock(run: Run): () => void { return lockRound(run.round); }
export function lockAsync(run: Run): Promise<() => Promise<void>> { return host.lockFolderAsync(run.round, "workflow.lock", "a workflow transition"); }
export async function lockedSince(run: Run): Promise<number | undefined> {
  try { return (await stat(join(run.round, "workflow.lock"))).mtimeMs; } catch { return undefined; }
}
function present(file: string): boolean {
  try { lstatSync(file); return true; }
  catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return false; throw e; }
}
function sameFolder(left: string, right: string): boolean {
  if (left === right) return true;
  try { return realpathSync(left) === realpathSync(right); } catch { return false; }
}

function message(e: unknown): string { return e instanceof Error ? e.message : String(e); }

export function matches(session: Owner, owner?: Owner): boolean { return host.matches(session, owner); }
