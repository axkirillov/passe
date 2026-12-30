import { tellingWith } from "./card-outcome.ts";
import { cardReport } from "./card-wake.ts";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { closeSync, constants, copyFileSync, existsSync, fstatSync, mkdirSync, openSync, readSync, renameSync, rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";

import { linked, taskOf } from "./about.ts";
import type { Agent } from "./agent.ts";
import { byFile, harnessFor, harnesses, journalDir, savedHarness, resumeFlags, guestHarness } from "./harness-plugins.ts";
import { conversationFile } from "./conversation.ts";
import { patientLine, readProcesses, scan, stale, type Session } from "./line.ts";
import { openingMessage } from "./handoff-context.ts";
import { loadHandoff, noHandoffPlugin } from "./handoff-plugins.ts";
import { defaultModelId, defaultPick, modelFor } from "./models.ts";
import { preparedMessage } from "./continuation.ts";
import { claim, dir as logDir, idOf, open as logFor, taskAt } from "./log.ts";
import { allWithoutNotes as archivedRecords } from "./archived.ts";
import { allWithoutNotes as parkRecords, keyOf, read as readParked, sameOwner, unask } from "./parked.ts";
import { taskHome, requestOf, roundIdOf } from "./paths.ts";
import { carry } from "./rename.ts";
import { backendOf, chosen, multiplexer, sessionNameFor, sessionOf, type Backend, type Multiplexer } from "./multiplexer.ts";
import { hostDetail, inspectHost, inspectHostAsync, isHost, launchHostAsync, newHostAddressAsync, sealHostLaunch, stopHost, stopHostAsync, type HostState } from "./session-host.ts";
import { sharedRead } from "./shared-read.ts";
import { keyedTurns } from "./keyed-turns.ts";
import { adapterFor } from "./multiplexer-plugins.ts";
import { tmux } from "./tmux.ts";
import { trust } from "./trust.ts";
import { reapOnceGone, snapshotPane } from "./reap.ts";
import { endSession, rememberSession, type Conversation } from "./task-history.ts";
import { requireWorktree } from "./worktree.ts";
import { answersPrompt } from "./answers.ts";
import { heldByRequest, heldForAnswer, heldForHandoff } from "./border.ts";
import { betweenTurns } from "./handoff-watch.ts";
import { matches, type Identity } from "./session-identity.ts";
import { lockFolder } from "./folder-lock.ts";
import { atomic } from "./atomic.ts";
import { retireLaunch } from "./retire-launch.ts";
import { saveFirstTarget, checkLateLaunch, sealFirstLaunch, taskRound, type FirstLaunch } from "./first-launch.ts";
import { noWorkflows, workflowsInUse } from "./workflows-use.ts";
import { firstLaunchWorkflow, workflowsApi } from "./workflow-services.ts";
import type { FirstLaunchRun, HandoffRun, PhaseEnd, WorkflowRow } from "./plugin-api.ts";
import { agentSpec, paneCommand, recordEnv, type Plugins } from "./agent-launch.ts";
import { initialTaskPrompt, onMachine } from "./machine.ts";
import { recordFailed, recordFound, recordLaunch, recordPane } from "./launch-record.ts";
import { allRecords, current as activeStates, endUnstartedLaunch, recordsAt, updateRecord, type SessionRecord } from "./session-record.ts";
import { abandonStep, advanceStep, beginStep, finishStep, leftPaneOf, recordExpoHandoff, recordOfSession } from "./record-steps.ts";
import type { Result, Runner } from "./plugin-api.ts";
export type { Result };

export type OpenRequest = {
  cwd: string;
  agent: Agent;
  resume?: string;
  resumeId?: string;
  recoveryOf?: string;
  wake?: SessionRecord["run"]["wake"] & { source?: string };
  requireNew?: boolean;
  openLog?: boolean;
  log?: string;
  message?: string;
  flags?: string[];
  source?: Session;
  launchId?: string;
  previous?: Conversation;
  targeted?: (pane: string, record?: string) => void;
};
export type Opened = { ok: true; session: Session; reused: boolean } | { ok: false; why: string; failedWake?: string };
export type Ticked = Result & { stuck?: { round: string; since: number } };
export type Runtime = {
  tmux(args: string[]): string;
  zellij?: Runner;
  backend(): Backend;
  sessions(): Session[];
  observe?(): Promise<Observed>;
  sleep(): Promise<void>;
  validate(cwd: string): string;
  received(session: Session, prompt: string): boolean;
  cont(pid: number): void;
  inPane(target: string, agent: Agent): InPane;
  timeout: number;
};
export type InPane = "running" | "absent" | "closed";
export type Observed = { sessions: Session[]; hostFacts?: Record<string, HostState> };

const observeBudgetMs = 20_000;

export const runtime: Runtime = {
  tmux,
  backend: () => chosen(),
  sessions: () => { stale(); return scan().sessions; },
  observe: sharedRead(() => patientLine(observeBudgetMs)),
  sleep: () => new Promise((done) => setTimeout(done, 250)),
  validate: requireWorktree,
  received: receivedPrompt,
  cont: resume,
  inPane: agentInPane,
  timeout: 180_000,
};

export async function look(io: Runtime): Promise<Observed> {
  return io.observe ? io.observe() : { sessions: io.sessions() };
}

const opening = keyedTurns();

export function reserveDestination(cwd: string) {
  const root = join(taskHome(), "launches");
  mkdirSync(root, { recursive: true });
  const key = createHash("sha256").update(JSON.stringify([onMachine(cwd)?.machine, taskOf(cwd)])).digest("hex");
  return lockFolder(root, key + ".lock", "A launch in this worktree");
}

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

const hostInPane = (state: HostState): InPane => ["ended", "launch-error"].includes(state.phase) ? "closed" : "running";

export function agentInPane(target: string, agent: Agent): InPane {
  if (isHost(target)) return hostInPane(inspectHost(target));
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

export type Naming = { harnessId?: string; record?: string; resumed?: boolean };

export function launchCommand(request: OpenRequest, dirs?: Plugins, naming: Naming = {}): string {
  return paneCommand(launchSpec(request, dirs, naming), request.cwd);
}

function launchSpec(request: OpenRequest, dirs?: Plugins, naming: Naming = {}) {
  const flags = launchFlags(request);
  const task = (request.log && idOf(request.log)) || taskAt(request.cwd);
  return agentSpec(
    {
      agent: request.agent, resume: request.resume, flags, message: request.message, cwd: request.cwd,
      ...(task ? { task } : {}), ...(naming.record ? { record: naming.record } : {}),
      ...(naming.resumed === undefined ? {} : { resumed: naming.resumed }),
    },
    dirs,
    naming.harnessId ? () => naming.harnessId! : undefined,
  );
}

export async function openSession(request: OpenRequest, io: Runtime = runtime): Promise<Opened> {
  let target = "";
  let record: SessionRecord | undefined;
  let release: (() => void) | undefined;
  let endTurn: (() => void) | undefined;
  try {
    const cwd = io.validate(request.cwd);
    endTurn = await opening(taskOf(cwd));
    release = reserveDestination(cwd);
    if (request.resume && /[\r\n|]/.test(request.resume)) throw new Error("the resume reference contains a command separator.");
    if (request.resume && byFile(request.agent)) {
      const agent = savedHarness(request.agent, request.resume);
      request = { ...request, agent, flags: resumeFlags(agent, request.flags) };
    }
    const plugin = harnessFor(request.agent);
    const before = (await look(io)).sessions;
    const oldPids = new Set(before.filter(s => !s.machine || !isHost(s.address)).map(s => s.pid));
    const resumeId = request.resumeId ?? request.resume;
    const existing = before.filter(s => taskOf(s.cwd) === taskOf(cwd));
    if (request.source) {
      const source = request.source;
      if (existing.some(s => !matches(s, source) || s.pid !== source.pid || s.address !== source.address)) {
        throw new Error(cwd + " already has another live session. Nothing was replaced.");
      }
    } else {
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
    const address = adapter.kind === "run" ? await newHostAddressAsync(cwd, backend) : undefined;
    const mux = address ? undefined : muxFor(io, backend);
    const exists = mux?.hasSession(name) ?? false;
    const source = request.source?.address;
    if (exists && !(source && backendOf(source) === backend && sessionOf(source) === name)) {
      throw new Error(`${backend} session ${name} already exists; nothing was replaced.`);
    }
    if (request.openLog) request = { ...request, log: logFor(cwd) };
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
    const spec = launchSpec(launching, undefined, { harnessId, resumed: !!request.resume });
    record = recordLaunch({
      agent: request.agent, cwd, harnessId, address, transcript: address ? reference : undefined, task: (request.log && idOf(request.log)) || undefined,
      previousRecord: request.recoveryOf ?? request.wake?.source, wake: address ? request.wake : undefined, previousHarnessId: (request.previous ?? request.source)?.sessionId, flags: launching.flags,
    });
    if (record) Object.assign(spec.env, recordEnv(record.id));
    if (address) {
      if (!record) throw new Error("Could not save the run UUID before launch.");
      target = address;
      request.targeted?.(address, record.id);
      await launchHostAsync(address, cwd, spec.argv, spec.env);
    } else {
      target = mux!.launch({
        session: name, window: workflowWindowName ?? (exists ? "handoff" : name), cwd, env: {}, command: paneCommand(spec, cwd), alongside: exists, sized: true,
      });
      recordPane(record, target);
      request.targeted?.(target, record?.id);
      if (reference) mux!.tag(target, "passe_transcript", reference);
    }
    const until = Date.now() + io.timeout;
    let seen = false;
    let pane: InPane = "running";
    for (;;) {
      const lastLook = Date.now() >= until;
      const observed = await look(io);
      const found = observed.sessions.find((s) =>
        (address || !oldPids.has(s.pid)) && s.address === target && taskOf(s.cwd) === cwd && s.agent === request.agent &&
        s.status !== "starting" && (!resumeId || s.sessionId === resumeId) &&
        (!request.source || resumeId || s.sessionId !== request.source.sessionId) &&
        (address ? s.host?.phase === "ready" && !s.sessionId.startsWith("record:") : !request.message || io.received(s, request.message)));
      if (found) {
        const task = recordSession(request, found);
        recordFound(record, found, () => request.recoveryOf && reference ? reference : transcriptOf(found), task);
        return { ok: true, session: found, reused: false };
      }
      pane = address && io.observe
        ? hostInPane((record && observed.hostFacts?.[record.id]) ?? await inspectHostAsync(address))
        : io.inPane(target, request.agent);
      if (pane === "running") seen = true;
      if (pane === "closed" || seen && pane === "absent") break;
      if (lastLook) break;
      await io.sleep();
    }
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
  } finally { release?.(); endTurn?.(); }
}

function recordSession(request: OpenRequest, session: Session): string | undefined {
  const log = request.log ?? bookFor(session.cwd, session.cwd);
  const id = log ? idOf(log) : undefined;
  if (!id) return undefined;
  const transcript = byFile(session.agent) && request.recoveryOf ? request.resume : conversationFile(session.agent, session.sessionId, session.cwd);
  rememberSession(id, session, transcript, request.previous ?? request.source);
  if (request.source || request.requireNew) claim(taskOf(session.cwd), id);
  if (request.source) carry(taskOf(request.source.cwd), taskOf(session.cwd));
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
  if (heldForHandoff(source)) return { ok: false, why: "the session has an unanswered request; handoff is held." };
  let run: HandoffRun | undefined;
  let release: (() => void) | undefined;
  try {
    run = workflowsInUse()?.workflows.handoff(source, !!options.advance, options.expectedPhase, workflowsApi());
    if (options.expectedPhase && !run) throw new Error("The workflow has already moved on.");
    release = run?.release;
    if (!run && !options.advance && !options.resume && !loadHandoff()) throw new Error(noHandoffPlugin);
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
    const phaseFinished = run?.advancing;
    const resume = options.resume && !phaseFinished ? source.sessionId : undefined;
    const owner = byFile(source.agent) ? savedHarness(source.agent, transcript) : source.agent;
    if (agent === source.agent && (resume || (!options.chosen && !options.flags))) agent = owner;
    if (resume && agent !== owner) throw new Error("a conversation cannot be resumed in a different harness.");
    let flags = options.flags ?? flagsCarried({ ...source, agent: options.chosen ? source.agent : agent }, agent);
    const advance = !!options.advance || phaseFinished;
    const chosen = options.chosen && !advance ? { agent, flags: flags ?? [] } : undefined;
    let destination = options.cwd ?? source.cwd;
    if (typeof destination === "function") {
      const harness = run && !chosen ? run.agent() : agent;
      destination = await destination(harness);
    }
    const cwd = io.validate(destination);
    const log = run?.log ?? bookFor(taskOf(source.cwd), taskOf(source.cwd));
    if (log) {
      if (!existsSync(log)) throw new Error(`the log is missing: ${log}`);
      const logId = idOf(log);
      if (!logId) throw new Error("the session log is not in the log store.");
    }
    const taskId = log ? idOf(log) : undefined;
    if (taskId) rememberSession(taskId, source, transcript);
    const roundId = run ? roundIdOf(run.round) : taskId;
    const request = roundId && existsSync(requestOf(roundId)) ? requestOf(roundId) : undefined;
    let message = openingMessage({
      kind: "handoff", log, task: request, transcript,
      note: preparedMessage(source), unread: answersPrompt(source.unread ?? []),
    });
    const report = cardReport(source);
    if (report.text) message = [message, report.text].filter(Boolean).join("\n\n");
    let launchId: string | undefined;
    if (run) {
      ({ agent, flags, prompt: message, launchId } = run.launch(cwd, message, chosen));
      if (resume && agent !== owner) throw new Error("the configured workflow harness cannot resume this conversation.");
    }
    if (resume && !byFile(agent) && cwd !== taskOf(source.cwd)) {
      const destination = conversationFile(agent, resume, cwd);
      if (!destination) throw new Error("This harness cannot move a conversation between folders.");
      mkdirSync(dirname(destination), { recursive: true });
      copyFileSync(transcript, destination, constants.COPYFILE_EXCL);
    }
    beforeLaunch = false;
    const result = await tellingWith(report.files, () => openSession({ cwd, agent, resume: byFile(agent) && resume ? transcript : resume, resumeId: resume, log, message, flags, source,
      launchId, targeted: (pane) => { launched = pane; run?.targeted(pane); } }, io));
    if (!result.ok) {
      run?.failed(result.why, false);
      abandonStep(source, result.why, launched ? { leftPane: launched } : {}, ["handoff", "move"]);
      return result;
    }
    run?.ready(result.session);
    advanceStep(source, "successor-ready", `successor ${result.session.address ?? result.session.sessionId} is ready`, { detail: { successor: result.session.sessionId } });
    const afterTurn = !!run && !!options.retireAfterTurn;
    if (run) {
      run.settled(afterTurn);
      settled = true;
      release?.();
      release = undefined;
    }
    if (afterTurn) {
      cancelPendingStop(source);
      return { ok: true, note: `${result.session.worktree} started on ${result.session.agent}. Passe closes this session once it ends its turn.` };
    }
    const retired = await retireLater(source, result.session, io);
    if (retired.ok && taskId && (source.agent !== result.session.agent || source.sessionId !== result.session.sessionId)) endSession(taskId, source);
    if (!run) return retired;
    if (retired.ok) run.retired();
    return retired.ok ? retired : leftOpen(result.session, retired.why);
  } catch (e) {
    if (!settled) run?.failed(error(e), beforeLaunch);
    abandonStep(source, error(e), launched ? { leftPane: launched } : {}, ["handoff", "move"]);
    return { ok: false, why: error(e) };
  }
  finally { release?.(); }
}

function forgetLeftPane(source: Session): void {
  try {
    const record = recordOfSession(source);
    if (record?.leftPane) updateRecord(record.id, { leftPane: undefined }, { cause: "the pane a handoff left is gone", by: "window" });
  } catch {}
}

export async function endPhase(source: Session, note: string, next?: string, io: Runtime = runtime): Promise<PhaseEnd> {
  return workflowsInUse()?.workflows.endPhase(source, note, next, workflowsApi({ io })) ?? { ok: false, why: noWorkflows };
}

export function lockLaunch(round: string): () => void {
  const release = lockFolder(round, "launch.lock", "a task launch");
  try {
    const runner = workflowsInUse()?.workflows;
    const unlock = runner?.definition(round) ? runner.lock(round) : undefined;
    return () => { try { unlock?.(); } finally { release(); } };
  } catch (error) { release(); throw error; }
}

type FirstSession = { cwd: string; expo?: Identity; agent: Agent; flags?: string[] };

export function startSession(
  round: string,
  expo: Identity,
  options: { cwd: CreateWorktree; agent: Agent; flags?: string[] },
  io: Runtime = runtime,
): Promise<Result> {
  return launchFirst(round, io, async run => {
    const refused = run?.admit(expo);
    if (refused) throw new Error(refused);
    const agent = run ? run.agent() : options.agent;
    return { agent, flags: options.flags, cwd: io.validate(await options.cwd(agent)), expo };
  });
}

export function retireFirstLaunch(first: FirstLaunch, replacement: string, io: Runtime = runtime) {
  return retireLaunch(first, replacement, io);
}

export function retryFirstLaunch(task: string, expected?: string, io: Runtime = runtime): Promise<Result> {
  return launchFirst(taskRound(task), io, run => {
    const { cwd, expo, latest } = sealFirstLaunch(task, expected, run && (attempt => run.waitingFor(attempt)), io);
    return { cwd, expo, agent: latest.agent, flags: flagsCarried(latest, latest.agent) };
  });
}

export function endFirstLaunch(task: string, expected: string, io: Runtime = runtime): Result {
  let release: (() => void) | undefined;
  try {
    const round = taskRound(task);
    release = lockLaunch(round);
    const run = firstLaunchWorkflow(round);
    const { latest, state, cwd } = sealFirstLaunch(task, expected, run && (attempt => run.waitingFor(attempt)), io);
    const ended = endUnstartedLaunch(latest, state);
    if (!ended.ok) throw new Error(ended.why);
    const note = "The host confirmed the first session never started. The task ended without retry.";
    atomic(join(round, "ended.md"), `# Task ended without retry\n\n${note}\n\nThe worktree is kept at \`${cwd}\`.\n`, true);
    run?.ended();
    rmSync(join(round, "failed.md"), { force: true });
    return { ok: true, note };
  } catch (e) { return { ok: false, why: error(e) }; }
  finally { release?.(); }
}

export function routeLateLaunch(task: string, expected: string, io: Runtime = runtime): Result {
  let release: (() => void) | undefined;
  let destination: (() => void) | undefined;
  try {
    const round = taskRound(task);
    release = lockLaunch(round);
    if (firstLaunchWorkflow(round)) throw new Error("The workflow records its own successor.");
    destination = reserveDestination(checkLateLaunch(task, expected).cwd);
    const { cwd, expo, pane, pid } = checkLateLaunch(task, expected);
    const session = io.sessions().find(s => s.address === pane && taskOf(s.cwd) === cwd && s.host?.phase === "ready" &&
      (pid === undefined || s.pid === pid) && !s.sessionId.startsWith("record:"));
    if (!session) throw new Error(`${pane} is no longer the ready session of this launch.`);
    recordSession({ cwd, agent: session.agent, log: logDir(task), previous: expo, requireNew: true }, session);
    publishRoute(round, expo, cwd, session);
    if (expo) endSession(task, expo);
    return { ok: true, note: `${session.worktree} started on ${session.agent}. Its readiness was confirmed late.` };
  } catch (e) { return { ok: false, why: error(e) }; }
  finally { destination?.(); release?.(); }
}

export function startDirectSession(round: string, first: Omit<FirstSession, "expo">, io: Runtime = runtime, open?: (request: OpenRequest) => Promise<Opened>) {
  return launchFirst(round, io, () => first, open);
}

async function launchFirst(round: string, io: Runtime, prepare: (run?: FirstLaunchRun) => FirstSession | Promise<FirstSession>, open?: (request: OpenRequest) => Promise<Opened>): Promise<Result & { session?: Session }> {
  let run: FirstLaunchRun | undefined;
  let release: (() => void) | undefined;
  let first: FirstSession;
  try {
    release = lockLaunch(round);
    if (existsSync(join(round, "ended.md"))) throw new Error("This task has ended. Nothing was started.");
    if (existsSync(join(round, "worktree"))) throw new Error("this task already has a session; nothing was started.");
    run = firstLaunchWorkflow(round);
    first = await prepare(run);
  } catch (e) { release?.(); return { ok: false, why: error(e) }; }
  try {
    const { cwd, expo } = first;
    const id = roundIdOf(round);
    const log = run?.log ?? logDir(id);
    if (!existsSync(log)) throw new Error(`the log is missing: ${log}`);
    const taskId = idOf(log);
    if (!taskId) throw new Error("the task log is not in the log store.");
    let transcript: string | undefined;
    if (expo) {
      transcript = conversationFile(expo.agent, expo.sessionId, expo.cwd);
      if (!transcript) throw new Error(`the expo's transcript ${expo.sessionId} was not found.`);
      rememberSession(taskId, expo, transcript);
    } else if (run) throw new Error("A workflow requires an Expo predecessor.");
    const request = existsSync(requestOf(id)) ? requestOf(id) : undefined;
    let message = initialTaskPrompt(cwd, openingMessage({ kind: "start", log, task: request, transcript }));
    let { agent, flags } = first;
    let launchId: string | undefined;
    if (run && expo) ({ agent, flags, prompt: message, launchId } = run.launch(expo, cwd, message));
    const opening: OpenRequest = { cwd, agent, log, message, flags, previous: expo, requireNew: true,
      launchId, targeted: (pane, record) => {
        saveFirstTarget(round, cwd, pane, record);
        run?.targeted(pane);
      } };
    const result = await (open ? open(opening) : openSession(opening, io));
    if (!result.ok) {
      run?.failed(result.why);
      return result;
    }
    if (open) claim(cwd, taskId);
    run?.ready(result.session);
    publishRoute(round, expo, cwd, result.session);
    if (expo) endSession(taskId, expo);
    run?.settled();
    return { ok: true, ...(expo ? {} : { session: result.session }), note: `${result.session.worktree} started on ${result.session.agent}.` };
  } catch (e) {
    run?.failed(error(e));
    return { ok: false, why: error(e) };
  }
  finally { release?.(); }
}

function leftOpen(target: Session, why: string): Result {
  return { ok: true, note: `${target.worktree} handed off to ${target.agent}. The previous session is still open (${why.replace(/\.$/, "")}); passe keeps trying to close it.` };
}

function cancelPendingStop(source: Identity): void {
  const key = keyOf(source.cwd);
  const pending = readParked(key);
  if (pending && sameOwner(source, pending)) unask(pending);
}

function hostHeld(source: Identity, sessions: Session[]): Result | undefined {
  const live = sessions.find(s => s.address === source.address);
  if (live && heldForHandoff(live)) return { ok: false, why: "The source has an unanswered request; cleanup is held." };
}

function hostStopped(source: Identity, target: Session, stopped: boolean): Result {
  if (!stopped) return { ok: false, why: `The source run ${source.address} has not confirmed exit.` };
  finishStep(source, "ended", "handed off", { leaving: null });
  return { ok: true, note: `${target.worktree} handed off to ${target.agent}.` };
}

async function retireLater(source: Identity, target: Session, io: Runtime, forward = true, observed?: Session[]): Promise<Result> {
  if (!source.address || source.address === target.address) return retire(source, target, io, forward, observed);
  cancelPendingStop(source);
  const sessions = observed ?? (await look(io)).sessions;
  if (!isHost(source.address)) return retire(source, target, io, forward, sessions);
  const refused = hostHeld(source, sessions);
  if (refused) return refused;
  try { return hostStopped(source, target, await stopHostAsync(source.address)); }
  catch (e) { return { ok: false, why: error(e) }; }
}

function retire(source: Identity, target: Session, io: Runtime, forward = true, observed?: Session[]): Result {
  cancelPendingStop(source);
  if (!source.address) return { ok: true, note: `${target.worktree} started on ${target.agent}.` };
  if (isHost(source.address)) {
    if (source.address === target.address) return { ok: false, why: "The source and successor have the same run address." };
    const refused = hostHeld(source, observed ?? io.sessions());
    if (refused) return refused;
    try {
      return hostStopped(source, target, stopHost(source.address));
    } catch (e) { return { ok: false, why: error(e) }; }
  }
  const localTargetPid = target.machine && isHost(target.address) ? undefined : target.pid;
  const live = (observed ?? io.sessions()).find(s => matches(s, source) && s.pid !== localTargetPid);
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
  if (heldForHandoff(live)) return { ok: false, why: "the source has an unanswered request; cleanup is held." };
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
  retire(round: string, source: Identity, target: Session, forward: boolean): Promise<Result>;
  advance(round: string, index: number, source: Session): Promise<Result>;
};

export async function retireRecorded(round: string, source: Identity, target: Session, forward: boolean): Promise<Result> {
  const observed = (await look(runtime)).sessions;
  const successor = observed.find(s => sameRun(s, target) && s.status !== "starting" && (!isHost(s.address) || s.host?.phase === "ready"));
  if (!successor || !workflowsInUse()?.workflows.canRetire(round, source, successor, workflowsApi())) {
    return { ok: false, why: "The workflow handoff changed; no session was stopped." };
  }
  if (source.address && isHost(source.address) && !observed.some(s => sameRun(s, source))) {
    const state = await inspectHostAsync(source.address);
    if (state.phase !== "ended" && state.phase !== "launch-error") return { ok: false, why: "The source session could not be verified; it was not stopped." };
  }
  return retireLater(source, successor, runtime, forward, observed);
}

function sameRun(session: Identity, owner?: Identity): boolean {
  return !!owner && matches(session, owner) && session.address === owner.address && session.pid === owner.pid;
}

export async function advanceRecorded(round: string, index: number, source: Session): Promise<Result> {
  const live = (await look(runtime)).sessions.find(s => sameRun(s, source));
  if (!live || heldForAnswer(live) || !betweenTurns(live)) return { ok: false, why: "The session is no longer ready for that handoff." };
  return handoffSession(live, { advance: true, expectedPhase: { round, index } });
}

export async function tickWorkflows(sessions: Session[], io: Runtime = runtime, current: () => boolean = () => true, candidates?: readonly WorkflowRow[], sessionsReadAt = Infinity, transitions?: WorkflowTransitions): Promise<Ticked[]> {
  return workflowsInUse()?.workflows.tick({ sessions, current, candidates, sessionsReadAt, transitions }, workflowsApi({ io })) ?? [];
}

export function retryWorkflow(round: string, io: Runtime = runtime, expectedAddress?: string): Result {
  return workflowsInUse()?.workflows.retry(round, expectedAddress, workflowsApi({ io })) ?? { ok: false, why: noWorkflows };
}

export function launchApi(io: Runtime = runtime) {
  return {
    timeout: io.timeout,
    validate: io.validate,
    sessions: io.sessions,
    received: io.received,
    handoff: (source: Session, options: Parameters<typeof handoffSession>[1]) => handoffSession(source, options, io),
    launch: (request: OpenRequest) => openSession(request, io),
    retire: (source: Identity, target: Session, forward = true) => retire(source, target, io, forward),
    window: (pending: { cwd: string; id: string }) => stuckWindow(pending, io),
    closeUnstarted(target: string, harness: () => Agent) {
      if (isHost(target)) {
        const state = sealHostLaunch(target);
        if (state.phase !== "ended" && state.phase !== "launch-error") throw new Error(`${target}: ${hostDetail(state)}. No replacement was launched.`);
      } else if (owning(io, target).paneExists(target)) {
        const agent = harness();
        if (io.inPane(target, agent) === "running") throw new Error(`${agent} is running in ${target}, so it may still be starting. Inspect that pane, or close it and retry.`);
        owning(io, target).closePane(target);
      }
    },
    recordSuccessor(round: string, log: string, source: Identity, target: Session) {
      claim(target.cwd, idOf(log)!);
      if (!source.address) publishRoute(round, source, target.cwd, target);
      advanceStep(source, "successor-ready", `successor ${target.address ?? target.sessionId} is ready`, { detail: { successor: target.sessionId } });
      recordSession({ cwd: target.cwd, agent: target.agent, log, previous: source }, target);
    },
    recordRetired(log: string, source: Identity, target: Session) {
      const taskId = idOf(log);
      if (taskId && (source.agent !== target.agent || source.sessionId !== target.sessionId)) endSession(taskId, source);
    },
    leftOpen, awayWorktrees, sameRun,
  };
}

function stuckWindow(p: { cwd: string; id: string }, io: Runtime): string | undefined {
  const backend = io.backend();
  if (adapterFor(backend).kind === "run") return undefined;
  const target = muxFor(io, backend).windowPane(sessionNameFor(p.cwd), `workflow-${p.id}`);
  return target && sessionOf(target) === sessionNameFor(p.cwd) ? target : undefined;
}

function awayWorktrees(): Map<string, "parked" | "archived" | "binned"> {
  const away = new Map<string, "parked" | "archived" | "binned">();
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

function publishRoute(round: string, expo: Identity | undefined, cwd: string, target: Session): void {
  atomic(join(round, "session"), sessionOf(target.address!) + "\n", true);
  if (expo) recordExpoHandoff(expo, target.sessionId);
  atomic(join(round, "worktree"), cwd + "\n", true);
  archiveLaunchFailure(round);
}

function error(e: unknown): string {
  const stderr = (e as { stderr?: Buffer })?.stderr?.toString().trim();
  return stderr || (e instanceof Error ? e.message : String(e));
}
