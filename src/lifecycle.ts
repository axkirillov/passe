import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync, constants, copyFileSync, existsSync, fstatSync, mkdirSync, openSync, readSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

import { linked, taskOf } from "./about.ts";
import type { Agent } from "./agent.ts";
import { byFile, harnessFor, harnesses, journalDir, savedHarness, resumeFlags, guestHarness } from "./harness-plugins.ts";
import { conversationFile } from "./conversation.ts";
import { readProcesses, scan, stale, type Session } from "./line.ts";
import { handoffPrompt, transcriptList } from "./handoff-context.ts";
import { defaultModelId, defaultPick, modelFor } from "./models.ts";
import { preparedMessage } from "./continuation.ts";
import { claim, dir as logDir, idOf, open as logFor } from "./log.ts";
import { allWithoutNotes as archivedRecords } from "./archived.ts";
import { allWithoutNotes as parkRecords, keyOf, read as readParked, sameOwner, unask } from "./parked.ts";
import { requestOf, roundIdOf } from "./paths.ts";
import { carry } from "./rename.ts";
import { backendOf, chosen, multiplexer, sessionNameFor, sessionOf, type Backend, type Multiplexer } from "./multiplexer.ts";
import { hostDetail, inspectHost, isHost, launchHost, newHostAddress, sealHostLaunch, stopHost } from "./session-host.ts";
import { adapterFor } from "./multiplexer-plugins.ts";
import { tmux } from "./tmux.ts";
import type { Runner } from "./multiplexer-api.ts";
import { trust } from "./trust.ts";
import { reapOnceGone, snapshotPane } from "./reap.ts";
import { endSession, rememberSession, type Conversation } from "./task-history.ts";
import { requireWorktree } from "./worktree.ts";
import { answersPrompt } from "./answers.ts";
import { heldByRelay, heldForAnswer, heldForHandoff } from "./border.ts";
import { betweenTurns } from "./handoff-watch.ts";
import * as workflows from "./workflow-run.ts";
import { lockWorkflow } from "./workflow-lock.ts";
import { atomic } from "./workflow.ts";
import { retireLaunch } from "./retire-launch.ts";
import { sealFirstLaunch, taskRound, type FirstLaunch } from "./first-launch.ts";
import { agentSpec, paneCommand, recordEnv, type Plugins } from "./agent-launch.ts";
import { initialTaskPrompt, onMachine } from "./machine.ts";
import { recordFailed, recordFound, recordLaunch, recordPane } from "./launch-record.ts";
import { allRecords, current as activeStates, endUnstartedLaunch, recordsAt, updateRecord, type SessionRecord } from "./session-record.ts";
import { wokenOwner } from "./workflow-heir.ts";
import { abandonStep, advanceStep, beginStep, finishStep, leftPaneOf, recordExpoHandoff, recordOfSession } from "./record-steps.ts";

export type OpenRequest = {
  cwd: string;
  agent: Agent;
  resume?: string;
  resumeId?: string;
  recoveryOf?: string;
  wake?: SessionRecord["run"]["wake"] & { source?: string };
  requireNew?: boolean;
  log?: string;
  message?: string;
  flags?: string[];
  source?: Session;
  launchId?: string;
  previous?: Conversation;
  targeted?: (pane: string) => void;
};
export type Opened = { ok: true; session: Session; reused: boolean } | { ok: false; why: string; failedWake?: string };
export type Result = { ok: true; note: string; awaitsNote?: true } | { ok: false; why: string; uncertain?: true };
export type Ticked = Result & { stuck?: { round: string; since: number } };
export type Runtime = {
  tmux(args: string[]): string;
  zellij?: Runner;
  backend(): Backend;
  sessions(): Session[];
  sleep(): Promise<void>;
  validate(cwd: string): string;
  received(session: Session, prompt: string): boolean;
  cont(pid: number): void;
  inPane(target: string, agent: Agent): InPane;
  timeout: number;
};
export type InPane = "running" | "absent" | "closed";

export const runtime: Runtime = {
  tmux,
  backend: () => chosen(),
  sessions: () => { stale(); return scan().sessions; },
  sleep: () => new Promise((done) => setTimeout(done, 250)),
  validate: requireWorktree,
  received: receivedPrompt,
  cont: resume,
  inPane: agentInPane,
  timeout: 180_000,
};

function muxFor(io: Runtime, backend: Backend): Multiplexer {
  return multiplexer(backend, io === runtime ? {} : { tmux: io.tmux, zellij: io.zellij });
}

function owning(io: Runtime, address: string): Multiplexer {
  return muxFor(io, backendOf(address));
}

function paneExists(target: string, io: Runtime): boolean {
  if (!isHost(target)) return owning(io, target).paneExists(target);
  return !["ended", "launch-error"].includes(inspectHost(target).phase);
}

export function agentInPane(target: string, agent: Agent): InPane {
  if (isHost(target)) return ["ended", "launch-error"].includes(inspectHost(target).phase) ? "closed" : "running";
  let root: number | undefined;
  try { root = multiplexer(backendOf(target)).panePid(target); } catch { return "running"; }
  if (!root) return "closed";
  try {
    const { parents, args } = readProcesses(execFileSync("/bin/ps", ["-Ao", "pid=,ppid=,stat=,args="], { encoding: "utf8", maxBuffer: 8 << 20, timeout: 5_000 }));
    return agentUnder(root, agent, parents, args) ? "running" : "absent";
  } catch { return "running"; }
}

export function agentUnder(root: number, agent: Agent, parents: Map<number, number>, args: Map<number, string>): boolean {
  const family = new Set([root]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const [pid, parent] of parents) {
      if (!family.has(pid) && family.has(parent)) { family.add(pid); grew = true; }
    }
  }
  return [...family].some((pid) => runs(args.get(pid) ?? "", agent));
}

function runs(args: string, agent: Agent): boolean {
  const plugin = harnesses().get(agent);
  return !!plugin && (plugin.matches(args) || !!guestHarness(args, plugin));
}

export function resume(pid: number): void {
  try { process.kill(pid, "SIGCONT"); } catch {}
}

export function launchFlags(request: OpenRequest): string[] {
  const flags = request.flags ?? [];
  const { explicitDefault, effortFlag, requireModel } = harnessFor(request.agent).model;
  if (!explicitDefault || request.resume) return flags;
  const needsModel = requireModel && !flags.some(flag => flag === "--model" || flag.startsWith("--model="));
  const needsEffort = !flags.some(flag => flag === effortFlag || flag.startsWith(effortFlag + "="));
  if (!needsModel && !needsEffort) return flags;
  const pick = defaultPick(defaultModelId(request.agent));
  const model = needsModel ? ["--model", modelFor(pick.model).spec] : [];
  return [...model, ...flags, ...(needsEffort ? [effortFlag, pick.effort] : [])];
}

export type Naming = { harnessId?: string; record?: string };

export function launchCommand(request: OpenRequest, dirs?: Plugins, naming: Naming = {}): string {
  return paneCommand(launchSpec(request, dirs, naming), request.cwd);
}

function launchSpec(request: OpenRequest, dirs?: Plugins, naming: Naming = {}) {
  const flags = launchFlags(request);
  return agentSpec(
    { agent: request.agent, resume: request.resume, flags, message: request.message, ...(naming.record ? { record: naming.record } : {}) },
    dirs,
    naming.harnessId ? () => naming.harnessId! : undefined,
  );
}

export async function openSession(request: OpenRequest, io: Runtime = runtime): Promise<Opened> {
  let target = "";
  let record: SessionRecord | undefined;
  try {
    const cwd = io.validate(request.cwd);
    if (request.resume && /[\r\n|]/.test(request.resume)) throw new Error("the resume reference contains a command separator.");
    if (request.resume && byFile(request.agent)) {
      const agent = savedHarness(request.agent, request.resume);
      request = { ...request, agent, flags: resumeFlags(agent, request.flags) };
    }
    const plugin = harnessFor(request.agent);
    const before = io.sessions();
    const oldPids = new Set(before.filter(s => !s.machine || !isHost(s.address)).map(s => s.pid));
    const resumeId = request.resumeId ?? request.resume;
    if (!request.source) {
      const existing = before.filter((s) => taskOf(s.cwd) === cwd);
      if (existing.length) {
        if (request.requireNew) return { ok: false, why: "A session is already running. The original task was not sent again." };
        const same = existing.find((s) => s.agent === request.agent && (!resumeId || s.sessionId === resumeId));
        if (same?.host && same.host.phase !== "ready") return { ok: false, why: `${same.address}: ${hostDetail(same.host)}; nothing was replaced.` };
        if (same && request.recoveryOf) return { ok: false, why: "A session is already running; no recovery was launched." };
        if (same) {
          recordSession(request, same);
          return { ok: true, session: same, reused: true };
        }
        return { ok: false, why: `${cwd} already has a different live session; nothing was replaced.` };
      }
    }
    for (const prior of recordsAt(cwd)) {
      const pane = prior.run.pane;
      if (!pane || pane === request.source?.address || !isHost(pane) || !activeStates.includes(prior.state)) continue;
      const state = inspectHost(pane);
      if (state.phase !== "ended" && state.phase !== "launch-error") throw new Error(`${pane}: ${hostDetail(state)}; no duplicate was launched.`);
    }
    try { trust(request.agent, cwd); } catch {}
    const name = sessionNameFor(cwd);
    if (!/^[a-zA-Z0-9_-]+$/.test(name)) throw new Error("the session name is not safe.");
    const backend = request.recoveryOf ? "session-host" : io.backend();
    const adapter = adapterFor(backend);
    if (onMachine(cwd) && adapter.kind === "pane" && !adapter.guest) throw new Error(`${cwd} is on another machine; ${backend} does not support guest launches.`);
    const address = adapter.kind === "run" ? newHostAddress(cwd, backend) : undefined;
    const mux = address ? undefined : muxFor(io, backend);
    const exists = mux?.hasSession(name) ?? false;
    const source = request.source?.address;
    if (exists && !(source && backendOf(source) === backend && sessionOf(source) === name)) {
      throw new Error(`${backend} session ${name} already exists; nothing was replaced.`);
    }
    const workflowWindowName = request.launchId ? `workflow-${request.launchId}` : undefined;
    let launching: OpenRequest = { ...request, cwd, flags: launchFlags(request) };
    let reference = byFile(request.agent) ? request.resume : undefined;
    if (byFile(request.agent) && !request.resume) {
      const store = join(journalDir(plugin), "passe");
      mkdirSync(store, { recursive: true });
      const transcript = join(store, `${Date.now()}_${randomUUID()}.jsonl`);
      reference = transcript;
      launching = { ...launching, resume: transcript };
    }
    const harnessId = !byFile(request.agent) ? request.resume ?? randomUUID() : undefined;
    const spec = launchSpec(launching, undefined, { harnessId });
    record = recordLaunch({
      agent: request.agent, cwd, harnessId, address, transcript: address ? reference : undefined, task: (request.log && idOf(request.log)) || undefined,
      previousRecord: request.recoveryOf ?? request.wake?.source, wake: address ? request.wake : undefined, previousHarnessId: (request.previous ?? request.source)?.sessionId, flags: launching.flags,
    });
    if (record) Object.assign(spec.env, recordEnv(record.id));
    if (address) {
      if (!record) throw new Error("Could not save the run UUID before launch.");
      target = address;
      request.targeted?.(address);
      launchHost(address, cwd, spec.argv, spec.env);
    } else {
      target = mux!.launch({
        session: name, window: workflowWindowName ?? (exists ? "handoff" : name), cwd, env: {}, command: paneCommand(spec, cwd), alongside: exists, sized: true,
      });
      recordPane(record, target);
      request.targeted?.(target);
      if (reference) mux!.tag(target, "passe_transcript", reference);
    }
    const until = Date.now() + io.timeout;
    let seen = false;
    let pane: InPane = "running";
    do {
      const found = io.sessions().find((s) =>
        (address || !oldPids.has(s.pid)) && s.address === target && taskOf(s.cwd) === cwd && s.agent === request.agent &&
        s.status !== "starting" && (!resumeId || s.sessionId === resumeId) &&
        (!request.source || resumeId || s.sessionId !== request.source.sessionId) &&
        (address ? s.host?.phase === "ready" && !s.sessionId.startsWith("record:") : !request.message || io.received(s, request.message)));
      if (found) {
        const task = recordSession(request, found);
        recordFound(record, found, () => request.recoveryOf && reference ? reference : transcriptOf(found), task);
        return { ok: true, session: found, reused: false };
      }
      pane = io.inPane(target, request.agent);
      if (pane === "running") seen = true;
      if (pane === "closed" || seen && pane === "absent") break;
      await io.sleep();
    } while (Date.now() < until);
    if (address) throw new Error(`${address}: ${hostDetail(inspectHost(address))}. No ready successor was confirmed; the source was not stopped.`);
    if (pane === "closed") throw new Error(`the ${request.agent} agent's pane ${target} closed before it reported ready; the source was not closed.`);
    const screen = stoppedOn(target, io);
    const waited = seen && pane === "absent"
      ? `the ${request.agent} agent in ${target} exited before it reported ready.`
      : `the ${request.agent} agent in ${target} did not report ready within ${io.timeout / 1000}s.`;
    throw new Error(screen
      ? `${waited} Its pane is stopped on:\n\n${screen}\n\nThe pane was left open; the source was not closed.`
      : `${waited} Check that pane for a trust dialog or launch error. It was left open; the source was not closed.`);
  } catch (e) {
    if (record?.run.wake) {
      const why = error(e);
      updateRecord(record.id, { reason: why }, { cause: "wake not confirmed", by: "window" });
      return { ok: false, why, failedWake: record.id };
    }
    if (!isHost(record?.run.pane)) recordFailed(record, error(e));
    return { ok: false, why: error(e) };
  }
}

function recordSession(request: OpenRequest, session: Session): string | undefined {
  const log = request.log ?? bookFor(session.cwd, session.cwd);
  const id = log ? idOf(log) : undefined;
  if (!id) return undefined;
  const transcript = byFile(session.agent) && request.recoveryOf ? request.resume : conversationFile(session.agent, session.sessionId, session.cwd);
  rememberSession(id, session, transcript, request.previous ?? request.source);
  return id;
}

export function stoppedOn(target: string, io: Runtime): string {
  let screen: string;
  try { screen = owning(io, target).screen(target); } catch { return ""; }
  const lines = screen.split("\n").map((line) => line.replace(/\s+$/, "")).filter((line) => line.trim());
  return lines.slice(-12).map((line) => (line.length > 100 ? line.slice(0, 99) + "…" : line)).join("\n");
}

export function receivedPrompt(session: Session, prompt: string): boolean {
  try {
    const fd = openSync(transcriptOf(session), "r");
    const window = 524_288;
    const chunks: string[] = [];
    try {
      const size = fstatSync(fd).size;
      const starts = size > window ? [0, size - window] : [0];
      for (const start of starts) {
        const bytes = Buffer.alloc(Math.min(size, window));
        const count = readSync(fd, bytes, 0, bytes.length, start);
        chunks.push(bytes.subarray(0, count).toString("utf8"));
      }
    } finally { closeSync(fd); }
    for (const line of chunks.flatMap((chunk) => chunk.split("\n"))) {
      try {
        const entry = JSON.parse(line);
        if (entry.message?.role !== "user") continue;
        const content = entry.message.content;
        if (content === prompt || Array.isArray(content) && content.some((b) => b?.type === "text" && b.text === prompt)) return true;
      } catch {}
    }
  } catch {}
  return false;
}

export function transcriptOf(session: Session): string {
  const path = conversationFile(session.agent, session.sessionId, session.cwd);
  if (!path || !existsSync(path)) throw new Error(`no transcript was found for ${session.sessionId}.`);
  return path;
}

type Carried = Pick<Session, "agent" | "model" | "provider" | "effort">;

export function flagsCarried(session: Carried, target: Agent): string[] {
  const flags: string[] = [];
  const model = target === session.agent ? modelSpec(session) : undefined;
  if (model) flags.push("--model", model);
  const effort = session.effort?.trim().toLowerCase();
  if (effort && harnessFor(target).model.efforts.includes(effort)) flags.push(harnessFor(target).model.effortFlag, effort);
  return flags;
}

function modelSpec(session: Carried): string | undefined {
  if (!session.model) return undefined;
  if (!byFile(session.agent)) return session.model;
  if (session.provider) return `${session.provider}/${session.model}`;
  const fallback = harnessFor(session.agent).defaultModel?.();
  return fallback?.model === session.model ? `${fallback.provider}/${session.model}` : session.model;
}

function bookFor(source: string, cwd: string): string | undefined {
  const task = linked(source) ? source : cwd;
  return linked(task) ? logFor(task) : undefined;
}

type CreateWorktree = (agent: Agent) => string | Promise<string>;

export async function handoffSession(
  source: Session,
  options: { cwd?: string | CreateWorktree; agent?: Agent; resume?: boolean; flags?: string[]; advance?: boolean; retireAfterTurn?: boolean; chosen?: boolean; expectedPhase?: { round: string; index: number } } = {},
  io: Runtime = runtime,
): Promise<Result> {
  if (!source.address) return { ok: false, why: "the source session has no tmux pane." };
  if (heldForHandoff(source)) return { ok: false, why: "the session has an unanswered relay; handoff is held." };
  let run: workflows.Run | undefined;
  let release: (() => void) | undefined;
  try {
    const expected = options.expectedPhase;
    run = expected ? workflows.read(expected.round) : workflows.forSession(source);
    if (expected && (!run || run.status === "completed")) throw new Error("The workflow has already moved on.");
    if (run && run.status !== "completed") {
      release = workflows.lock(run);
      run = workflows.read(run.round)!;
      if (expected && (run.status !== "running" || run.pending || run.retiring || run.index !== expected.index || !workflows.matches(source, run.owner) || !workflows.completed(run))) throw new Error("The workflow is no longer ready for that handoff.");
      if (run.status !== "running" && run.status !== "routing") throw new Error(run.why ?? `workflow is ${run.status}.`);
      if (run.owner && !workflows.matches(source, run.owner)) throw new Error("the source is not this workflow's current session.");
    } else run = undefined;
  } catch (e) { release?.(); return { ok: false, why: error(e) }; }
  const left = leftPaneOf(source);
  if (left) {
    let open: boolean;
    try { open = paneExists(left, io); }
    catch (e) { release?.(); return { ok: false, why: `could not check the pane ${left} that a previous handoff left: ${error(e)}` }; }
    if (open) {
      release?.();
      return { ok: false, why: `a previous handoff left ${left} open; inspect or close it before retrying. No duplicate was started.` };
    }
    forgetLeftPane(source);
  }
  const begun = beginStep(source, "handoff", { exclusive: true, continues: ["move"], detail: { agent: options.agent ?? source.agent }, cause: "handoff asked" });
  if (!begun.ok) { release?.(); return { ok: false, why: `this session cannot hand off now: ${begun.why}.` }; }
  let launched: string | undefined;
  let beforeLaunch = true;
  let settled = false;
  try {
    let agent = options.agent ?? source.agent;
    const transcript = transcriptOf(source);
    const phaseFinished = !!run && run.status === "running" && workflows.completed(run);
    const resume = options.resume && !phaseFinished ? source.sessionId : undefined;
    const owner = byFile(source.agent) ? savedHarness(source.agent, transcript) : source.agent;
    if (agent === source.agent && (resume || (!options.chosen && !options.flags))) agent = owner;
    if (resume && agent !== owner) throw new Error("a conversation cannot be resumed in a different harness.");
    let flags = options.flags ?? flagsCarried({ ...source, agent: options.chosen ? source.agent : agent }, agent);
    const advance = !!options.advance || phaseFinished;
    const chosen = options.chosen && !advance ? { agent, flags: flags ?? [] } : undefined;
    let destination = options.cwd ?? source.cwd;
    if (typeof destination === "function") {
      const harness = run && !chosen ? workflows.configuration(run, workflows.handoffIndex(run, advance)).agent : agent;
      destination = await destination(harness);
    }
    const cwd = io.validate(destination);
    const log = run?.log ?? bookFor(taskOf(source.cwd), cwd);
    if (log) {
      if (!existsSync(log)) throw new Error(`the log is missing: ${log}`);
      const logId = idOf(log);
      if (!logId) throw new Error("the session log is not in the log store.");
      claim(cwd, logId);
    }
    carry(taskOf(source.cwd), taskOf(cwd));
    const taskId = log ? idOf(log) : undefined;
    if (taskId) rememberSession(taskId, source, transcript);
    const roundId = run ? roundIdOf(run.round) : taskId;
    const request = roundId && existsSync(requestOf(roundId)) ? requestOf(roundId) : undefined;
    let message = handoffPrompt(
      log, transcriptList(transcript), request,
      preparedMessage(source), undefined, answersPrompt(source.unread ?? []),
    );
    if (run) {
      const pending = workflows.prepare(run, source, cwd, advance, message, chosen);
      const config = workflows.successor(run, pending);
      agent = config.agent;
      flags = config.flags;
      message = pending.prompt;
      if (resume && agent !== owner) throw new Error("the configured workflow harness cannot resume this conversation.");
    }
    if (resume && !byFile(agent) && cwd !== taskOf(source.cwd)) {
      const destination = conversationFile(agent, resume, cwd);
      if (!destination) throw new Error("This harness cannot move a conversation between folders.");
      mkdirSync(dirname(destination), { recursive: true });
      copyFileSync(transcript, destination, constants.COPYFILE_EXCL);
    }
    beforeLaunch = false;
    const result = await openSession({ cwd, agent, resume: byFile(agent) && resume ? transcript : resume, resumeId: resume, log, message, flags, source,
      launchId: run?.pending?.id, targeted: (pane) => { launched = pane; if (run) workflows.targeted(run, pane); } }, io);
    if (!result.ok) {
      if (run) workflows.block(run, result.why);
      abandonStep(source, result.why, launched ? { leftPane: launched } : {}, ["handoff", "move"]);
      return result;
    }
    if (run) workflows.ready(run, result.session);
    advanceStep(source, "successor-ready", `successor ${result.session.address ?? result.session.sessionId} is ready`, { detail: { successor: result.session.sessionId } });
    const afterTurn = !!run && !!options.retireAfterTurn;
    if (run) {
      workflows.settled(run, source, afterTurn);
      settled = true;
      release?.();
      release = undefined;
    }
    if (afterTurn) {
      cancelPendingStop(source);
      return { ok: true, note: `${result.session.worktree} started on ${result.session.agent}. Passe closes this session once it ends its turn.` };
    }
    const retired = retire(source, result.session, io);
    if (retired.ok && taskId && (source.agent !== result.session.agent || source.sessionId !== result.session.sessionId)) endSession(taskId, source);
    if (!run) return retired;
    if (retired.ok) forgetRetired(run, source);
    return retired.ok ? retired : leftOpen(result.session, retired.why);
  } catch (e) {
    if (run && !settled && run.status !== "completed") workflows.block(run, error(e), beforeLaunch && !run.pending);
    abandonStep(source, error(e), launched ? { leftPane: launched } : {}, ["handoff", "move"]);
    return { ok: false, why: error(e) };
  }
  finally { release?.(); }
}

function forgetRetired(run: workflows.Run, source: workflows.Identity): void {
  let release: (() => void) | undefined;
  try {
    release = workflows.lock(run);
    const current = workflows.read(run.round);
    if (current?.retiring && workflows.matches(source, current.retiring)) workflows.retired(current);
  } catch {}
  finally { release?.(); }
}

function forgetLeftPane(source: Session): void {
  try {
    const record = recordOfSession(source);
    if (record?.leftPane) updateRecord(record.id, { leftPane: undefined }, { cause: "the pane a handoff left is gone", by: "window" });
  } catch {}
}

export async function endPhase(source: Session, note: string, next?: string, io: Runtime = runtime): Promise<workflows.PhaseEnd> {
  if (workflows.advancesOnEnd(source, next)) {
    const missing = missingWorktreeForNextPhase(source.cwd, io);
    if (missing) return { ok: false, why: missing };
  }
  const ended = workflows.phaseDone(source, note, next);
  if (!ended.ok || ended.final) return ended;
  if (heldByRelay(source)) return { ...ended, note: `${ended.note} A relay window is open, so the next phase starts once it is answered and this session ends its turn.` };
  const moved = await handoffSession(source, { advance: true, retireAfterTurn: true }, io);
  return moved.ok ? { ok: true, final: false, note: moved.note } : { ok: false, why: `the phase is done, but the next phase did not start: ${moved.why}` };
}

function missingWorktreeForNextPhase(cwd: string, io: Runtime): string | undefined {
  if (!existsSync(cwd)) {
    return `the worktree ${cwd} is gone, so the next phase cannot start. If the task is finished, run \`passe task done --message <file.md>\` in the background instead.`;
  }
  try {
    io.validate(cwd);
  } catch (e) {
    return `the next phase cannot start in ${cwd}: ${error(e)} If the task is finished, run \`passe task done --message <file.md>\` in the background instead.`;
  }
  return undefined;
}

type FirstSession = { cwd: string; expo: workflows.Identity; agent: Agent; flags?: string[] };

export function startSession(
  round: string,
  expo: workflows.Identity,
  options: { cwd: CreateWorktree; agent: Agent; flags?: string[] },
  io: Runtime = runtime,
): Promise<Result> {
  return launchFirst(round, io, async run => {
    if (run) {
      if (run.status !== "routing") throw new Error(run.why ?? `workflow is ${run.status}.`);
      run.owner = expo;
    }
    const agent = run ? workflows.configuration(run, 0).agent : options.agent;
    return { agent, flags: options.flags, cwd: io.validate(await options.cwd(agent)), expo };
  });
}

export function retireFirstLaunch(first: FirstLaunch, replacement: string, io: Runtime = runtime) {
  return retireLaunch(first, replacement, io);
}

export function retryFirstLaunch(task: string, expected?: string, io: Runtime = runtime): Promise<Result> {
  return launchFirst(taskRound(task), io, run => {
    const { cwd, expo, latest } = sealFirstLaunch(task, expected, run, io);
    return { cwd, expo, agent: latest.agent, flags: flagsCarried(latest, latest.agent) };
  });
}

export function endFirstLaunch(task: string, expected: string, io: Runtime = runtime): Result {
  let release: (() => void) | undefined;
  try {
    const round = taskRound(task);
    release = lockWorkflow(round);
    const run = workflows.read(round);
    const { latest, state, cwd } = sealFirstLaunch(task, expected, run, io);
    const ended = endUnstartedLaunch(latest, state);
    if (!ended.ok) throw new Error(ended.why);
    const note = "The host confirmed the first session never started. The task ended without retry.";
    atomic(join(round, "ended.md"), `# Task ended without retry\n\n${note}\n\nThe worktree is kept at \`${cwd}\`.\n`, true);
    if (run) workflows.skipAllPhases(run);
    rmSync(join(round, "failed.md"), { force: true });
    return { ok: true, note };
  } catch (e) { return { ok: false, why: error(e) }; }
  finally { release?.(); }
}

async function launchFirst(round: string, io: Runtime, prepare: (run?: workflows.Run) => FirstSession | Promise<FirstSession>): Promise<Result> {
  let run: workflows.Run | undefined;
  let release: (() => void) | undefined;
  let first: FirstSession;
  try {
    release = lockWorkflow(round);
    if (existsSync(join(round, "ended.md"))) throw new Error("This task has ended. Nothing was started.");
    if (existsSync(join(round, "worktree"))) throw new Error("this task already has a session; nothing was started.");
    run = workflows.read(round);
    first = await prepare(run);
  } catch (e) { release?.(); return { ok: false, why: error(e) }; }
  try {
    const { cwd, expo } = first;
    const id = roundIdOf(round);
    const log = run?.log ?? logDir(id);
    if (!existsSync(log)) throw new Error(`the log is missing: ${log}`);
    const taskId = idOf(log);
    if (!taskId) throw new Error("the task log is not in the log store.");
    claim(cwd, taskId);
    const transcript = conversationFile(expo.agent, expo.sessionId, expo.cwd);
    if (!transcript) throw new Error(`the expo's transcript ${expo.sessionId} was not found.`);
    rememberSession(taskId, expo, transcript);
    const request = existsSync(requestOf(id)) ? requestOf(id) : undefined;
    let message = initialTaskPrompt(cwd, handoffPrompt(log, transcriptList(transcript), request));
    let { agent, flags } = first;
    if (run) {
      const pending = run.pending ?? workflows.prepare(run, expo, cwd, false, message);
      ({ agent, flags } = workflows.successor(run, pending));
      message = pending.prompt;
    }
    const result = await openSession({ cwd, agent, log, message, flags, previous: expo, requireNew: true,
      launchId: run?.pending?.id, targeted: run ? (pane) => workflows.targeted(run!, pane) : undefined }, io);
    if (!result.ok) {
      if (run) workflows.block(run, result.why);
      return result;
    }
    if (run) workflows.ready(run, result.session);
    publishExpoRoute(round, expo, cwd, result.session);
    endSession(taskId, expo);
    if (run) workflows.settled(run);
    return { ok: true, note: `${result.session.worktree} started on ${result.session.agent}.` };
  } catch (e) {
    if (run) workflows.block(run, error(e));
    return { ok: false, why: error(e) };
  }
  finally { release?.(); }
}

function leftOpen(target: Session, why: string): Result {
  return { ok: true, note: `${target.worktree} handed off to ${target.agent}. The previous session is still open (${why.replace(/\.$/, "")}); passe keeps trying to close it.` };
}

function cancelPendingStop(source: workflows.Identity): void {
  const key = keyOf(source.cwd);
  const pending = readParked(key);
  if (pending && sameOwner(source, pending)) unask(pending);
}

function retire(source: workflows.Identity, target: Session, io: Runtime, forward = true, observed?: Session[]): Result {
  cancelPendingStop(source);
  if (!source.address) return { ok: true, note: `${target.worktree} started on ${target.agent}.` };
  if (isHost(source.address)) {
    if (source.address === target.address) return { ok: false, why: "The source and successor have the same run address." };
    const live = (observed ?? io.sessions()).find(s => s.address === source.address);
    if (live && heldForHandoff(live)) return { ok: false, why: "The source has an unanswered relay; cleanup is held." };
    try {
      if (!stopHost(source.address)) return { ok: false, why: `The source run ${source.address} has not confirmed exit.` };
    } catch (e) { return { ok: false, why: error(e) }; }
    finishStep(source, "ended", "handed off", { leaving: null });
    return { ok: true, note: `${target.worktree} handed off to ${target.agent}.` };
  }
  const localTargetPid = target.machine && isHost(target.address) ? undefined : target.pid;
  const live = (observed ?? io.sessions()).find(s => workflows.matches(s, source) && s.pid !== localTargetPid);
  if (!live) {
    try { process.kill(source.pid, 0); }
    catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ESRCH") {
        finishStep(source, "ended", "handed off; the source had already ended");
        return { ok: true, note: "the successor is ready; the source already ended." };
      }
    }
    return { ok: false, why: "the successor is ready, but the source identity could not be verified again. The source was not closed." };
  }
  if (heldForHandoff(live)) return { ok: false, why: "the source has an unanswered relay; cleanup is held." };
  if (!live.address) {
    advanceStep(source, "successor-ready", "successor ready; the source has no window to close");
    return { ok: true, note: `${target.worktree} handed off to ${target.agent}. The previous session (pid ${live.pid}) has no window and is still running; close it yourself.` };
  }
  try {
    if (forward && backendOf(live.address) === backendOf(target.address!)) owning(io, target.address!).bringForward(live.address, target.address!);
  } catch {}
  io.cont(live.pid);
  reapOnceGone(snapshotPane(live.pid, localTargetPid === undefined ? [] : [localTargetPid]));
  try { owning(io, live.address).closePane(live.address); }
  catch (e) { return { ok: false, why: `the successor is ready, but closing the source pane ${live.address} failed: ${error(e)}` }; }
  finishStep(source, "ended", "handed off", { leaving: null });
  for (const pid of new Set([live.pid, source.pid])) {
    if (!live.machine) harnesses().get(live.agent)?.forget?.({ pid });
  }
  if (live.machine) harnesses().get(live.agent)?.forget?.(live);
  return { ok: true, note: `${target.worktree} handed off to ${target.agent}.` };
}

export type WorkflowTransitions = {
  retire(round: string, source: workflows.Identity, target: Session, forward: boolean): Promise<Result>;
  advance(round: string, index: number, source: Session): Promise<Result>;
};

export function retireRecorded(round: string, source: workflows.Identity, target: Session, forward: boolean): Result {
  const observed = runtime.sessions();
  const run = workflows.read(round);
  const successor = observed.find(s => sameRun(s, target) && s.status !== "starting" && (!isHost(s.address) || s.host?.phase === "ready"));
  if (!successor || run?.status !== "running" || !sameRun(successor, run.owner) || (source.address && !sameRun(source, run.retiring))) {
    return { ok: false, why: "The workflow handoff changed; no session was stopped." };
  }
  if (source.address && isHost(source.address) && !observed.some(s => sameRun(s, source))) {
    const state = inspectHost(source.address);
    if (state.phase !== "ended" && state.phase !== "launch-error") return { ok: false, why: "The source session could not be verified; it was not stopped." };
  }
  return retire(source, successor, runtime, forward, observed);
}

function sameRun(session: workflows.Identity, owner?: workflows.Identity): boolean {
  return !!owner && workflows.matches(session, owner) && session.address === owner.address && session.pid === owner.pid;
}

export async function advanceRecorded(round: string, index: number, source: Session): Promise<Result> {
  const live = runtime.sessions().find(s => sameRun(s, source));
  if (!live || heldForAnswer(live) || !betweenTurns(live)) return { ok: false, why: "The session is no longer ready for that handoff." };
  return handoffSession(live, { advance: true, expectedPhase: { round, index } });
}

export async function tickWorkflows(sessions: Session[], io: Runtime = runtime, current: () => boolean = () => true, candidates?: readonly workflows.Run[], sessionsReadAt = Infinity, transitions?: WorkflowTransitions): Promise<Ticked[]> {
  const results: Ticked[] = [];
  let awayByCwd: Map<string, workflows.Away> | undefined;
  for (const found of candidates ?? workflows.runs()) {
    if (!current()) break;
    if (!found.phases.length || found.status === "completed" || found.status === "routing") continue;
    if (found.status === "parked" && !found.pending && !sessions.some(s => workflows.woken(found, s))) {
      if (await workflows.lockedSince(found) === undefined) continue;
      if (!current()) break;
    }
    let release: (() => Promise<void>) | undefined;
    let run: workflows.Run | undefined;
    let advance: Session | undefined;
    try {
      try { release = await workflows.lockAsync(found); }
      catch (e) {
        const since = await workflows.lockedSince(found);
        if (since !== undefined && Date.now() - since > io.timeout + 60_000) results.push({ ok: false, why: `${found.name}: ${error(e)}`, stuck: { round: found.round, since } });
        continue;
      }
      if (!current()) break;
      run = await workflows.readAsync(found.round);
      if (!run) continue;
      if (!current()) break;
      if (run.pending) {
        const p = run.pending;
        const source = sessions.find((s) => workflows.matches(s, p.source));
        if (source && heldForHandoff(source)) continue;
        if (!p.target) {
          const target = stuckWindow(p, io);
          if (!target || sessionOf(target) !== sessionNameFor(p.cwd)) {
            if (run.status === "blocked") {
              workflows.abandon(run);
              continue;
            }
            throw new Error("the interrupted workflow launch has no identifiable target; inspect the source session.");
          }
          workflows.targeted(run, target);
        }
        const target = sessions.find((s) => s.address === p.target && s.cwd === p.cwd && s.agent === workflows.successor(run!, p).agent &&
          s.status !== "starting" && (p.ready ? workflows.matches(s, run!.owner) : isHost(p.target) ? s.host?.phase === "ready" && !s.sessionId.startsWith("record:") : io.received(s, p.prompt)));
        if (!target && p.ready) {
          workflows.settled(run, source || isHost(p.source.address) ? p.source : undefined);
          results.push({ ok: true, note: `${run.name}: the handoff to ${p.target} had finished; the workflow is running again.` });
          continue;
        }
        if (!target && run.status === "blocked" && run.why && isHost(p.target)) continue;
        if (!target) throw new Error(`workflow successor ${p.target} is not ready; the source is kept and no duplicate will be launched.`);
        if (!p.ready) workflows.ready(run, target);
        claim(p.cwd, idOf(run.log)!);
        if (!p.source.address) {
          publishExpoRoute(run.round, p.source, p.cwd, target);
        }
        advanceStep(p.source, "successor-ready", `workflow successor ${target.address ?? target.sessionId} is ready`, { detail: { successor: target.sessionId } });
        const taskId = idOf(run.log);
        recordSession({ cwd: target.cwd, agent: target.agent, log: run.log, previous: p.source }, target);
        workflows.settled(run, p.source.address ? p.source : undefined);
        await release();
        release = undefined;
        const result = transitions ? await transitions.retire(run.round, p.source, target, true) : retire(p.source, target, io);
        if (result.ok && taskId && (p.source.agent !== target.agent || p.source.sessionId !== target.sessionId)) endSession(taskId, p.source);
        if (result.ok && p.source.address) forgetRetired(run, p.source);
        results.push(result.ok ? result : leftOpen(target, result.why));
      } else if (run.status === "running" || run.status === "parked" || (run.status === "blocked" && run.orphaned)) {
        const owner = sessions.find((s) => workflows.matches(s, run!.owner));
        const away = owner || run.status === "parked" || !run.owner ? undefined : (awayByCwd ??= awayWorktrees()).get(run.owner.cwd);
        const listCurrent = !owner && (run.status === "parked" || !await workflows.writtenSince(run, sessionsReadAt));
        const source = owner ?? (!away && listCurrent ? sessions.find((s) => s.status !== "starting" && workflows.woken(run!, s)) : undefined);
        if (!source) {
          if (away) workflows.park(run, away);
          else if (run.status === "running" && listCurrent) workflows.orphan(run);
          continue;
        }
        if (run.status === "running" && owner) workflows.repin(run, source);
        else workflows.adopt(run, source);
        if (run.retiring) {
          const retiring = run.retiring;
          const busy = run.retireAfterTurn && sessions.find((s) => workflows.matches(s, retiring));
          if (busy && !betweenTurns(busy)) continue;
          const forward = !!run.retireAfterTurn;
          if (forward) workflows.turnEnded(run);
          await release();
          release = undefined;
          const result = transitions ? await transitions.retire(run.round, retiring, source, forward) : retire(retiring, source, io, forward);
          if (result.ok) {
            const taskId = idOf(run.log);
            if (taskId && (retiring.agent !== source.agent || retiring.sessionId !== source.sessionId)) endSession(taskId, retiring);
            forgetRetired(run, retiring);
          }
          continue;
        }
        if (heldForAnswer(source) || !workflows.completed(run) || !betweenTurns(source)) continue;
        if (run.index === run.phases.length - 1 && run.next === undefined) {
          workflows.finish(run);
          results.push({ ok: true, note: `workflow ${run.name} completed.` });
        } else advance = source;
      }
    } catch (e) {
      if (run && release) workflows.block(run, error(e));
      results.push({ ok: false, why: error(e) });
    } finally { await release?.(); }
    if (advance && run && current()) results.push(await (transitions ? transitions.advance(run.round, run.index, advance) : handoffSession(advance, { advance: true }, io)));
  }
  return results;
}

export function retryWorkflow(round: string, io: Runtime = runtime, expectedAddress?: string): Result {
  const found = workflows.read(round);
  if (!found) return { ok: false, why: `there is no workflow in ${round}.` };
  let release: () => void;
  try { release = workflows.lock(found); } catch (e) { return { ok: false, why: error(e) }; }
  try {
    const run = workflows.read(round)!;
    const p = run.pending;
    if (expectedAddress && expectedAddress !== p?.target) return { ok: false, why: "The pending successor has changed." };
    const next = workflows.retryPhaseBeforeLaunch(run);
    if (run.status !== "blocked" || (!p && !next) || p?.ready) return { ok: false, why: `workflow ${run.name} has no stuck handoff to retry; it is ${run.status}.` };
    if (!existsSync(join(run.round, "worktree"))) return { ok: false, why: `workflow ${run.name} never started its first session; inspect the task before starting it again.` };
    const sessions = io.sessions();
    const owner = sessions.find((s) => workflows.matches(s, run.owner)) ?? onlySessionAfterHostOwner(run, sessions) ?? (p ? wokenOwner(run.owner, sessions, allRecords()) : undefined);
    if (!owner) return { ok: false, why: `the session that owns workflow ${run.name} is not running; nothing was retried.` };
    if (!p) {
      if (!owner.address || leftPaneOf(owner) || sessions.some(s => s !== owner && s.cwd === owner.cwd)) return { ok: false, why: "Cannot confirm the owner is the only session in the worktree; nothing was retried." };
      io.validate(owner.cwd);
      workflows.adopt(run, owner);
      return { ok: true, note: `workflow ${run.name}: passe will start phase ${next} from the completed phase.` };
    }
    const target = p.target ?? stuckWindow(p, io);
    if (target && isHost(target)) {
      const state = sealHostLaunch(target);
      if (state.phase !== "ended" && state.phase !== "launch-error") return { ok: false, why: `${target}: ${hostDetail(state)}. No replacement was launched.` };
    } else if (target && owning(io, target).paneExists(target)) {
      const agent = workflows.successor(run, p).agent;
      if (io.inPane(target, agent) === "running") return { ok: false, why: `${agent} is running in ${target}, so it may still be starting. Inspect that pane, or close it and retry.` };
      owning(io, target).closePane(target);
    }
    delete run.pending;
    workflows.adopt(run, owner);
    const moving = workflows.completed(run) ? `passe starts phase ${run.phases[p.index].name} again` : `phase ${run.phases[run.index].name} continues in its session`;
    return { ok: true, note: `workflow ${run.name}: the stuck handoff was cleared; ${moving}.` };
  } catch (e) { return { ok: false, why: error(e) }; }
  finally { release(); }
}

function onlySessionAfterHostOwner(run: workflows.Run, sessions: Session[]): Session | undefined {
  const previous = run.owner;
  if (!previous?.address || !isHost(previous.address)) return undefined;
  const inWorktree = sessions.filter(s => s.cwd === previous.cwd);
  const [only] = inWorktree;
  if (inWorktree.length !== 1 || only.agent !== previous.agent || !only.address || only.address === run.pending?.target || only.status === "starting" || leftPaneOf(only)) return undefined;
  const state = inspectHost(previous.address);
  return state.phase === "ended" || state.phase === "launch-error" ? only : undefined;
}

function stuckWindow(p: workflows.Pending, io: Runtime): string | undefined {
  const backend = io.backend();
  if (adapterFor(backend).kind === "run") return undefined;
  const target = muxFor(io, backend).windowPane(sessionNameFor(p.cwd), `workflow-${p.id}`);
  return target && sessionOf(target) === sessionNameFor(p.cwd) ? target : undefined;
}

function awayWorktrees(): Map<string, workflows.Away> {
  const away = new Map<string, workflows.Away>();
  for (const shelved of archivedRecords().reverse()) away.set(shelved.cwd, shelved.binned ? "binned" : "archived");
  for (const parked of parkRecords()) away.set(parked.cwd, "parked");
  return away;
}

function archiveLaunchFailure(round: string): void {
  const stale = ["failed.md", "handoff-failed"].filter(name => existsSync(join(round, name)));
  if (!stale.length) return;
  const archive = join(round, "retried");
  mkdirSync(archive, { recursive: true });
  for (const name of stale) renameSync(join(round, name), join(archive, name));
}

function publishExpoRoute(round: string, expo: workflows.Identity, cwd: string, target: Session): void {
  writeFileSync(join(round, "session"), sessionOf(target.address!) + "\n");
  recordExpoHandoff(expo, target.sessionId);
  writeFileSync(join(round, "worktree"), cwd + "\n");
  archiveLaunchFailure(round);
}

function error(e: unknown): string {
  const stderr = (e as { stderr?: Buffer })?.stderr?.toString().trim();
  return stderr || (e instanceof Error ? e.message : String(e));
}
