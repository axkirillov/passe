import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";

import { agentName, type Agent, type TaskChoice } from "./agent.ts";
import { unreadAnswers } from "./answers.ts";
import { requestSource, requestTitle } from "./request-source.ts";
import { userQueue as queue, type Waiting } from "./user-queue.ts";
import { askOf } from "./ask.ts";
import { backgroundJobDetail, idleDetail, midTurnDetail, requestDetail, shellDetail, startingDetail } from "./line-detail.ts";
import { settledParks, type Parked, type Stalled } from "./parked.ts";
import { ago, when } from "./when.ts";
import { waiting as waitingPlugin, type PluginWaiting } from "./waiting.ts";
import type { WaitStep } from "./parking.ts";
import { defaultConfig, loadPassConfig } from "./passe-config.ts";

export { ago };
import { slug, taskOf } from "./about.ts";

import { linksFor, type Pr } from "./prs.ts";
import { ticketOf, type Ticket } from "./tickets.ts";
import { nameOf } from "./rename.ts";
import { models } from "./models.ts";
import { journalTail, journalSessions, releaseInactiveJournals } from "./journal.ts";
import { byFile, harnesses, legacyAgent } from "./harness-plugins.ts";
import { conversationFile, conversationTail } from "./conversation.ts";
import { awaitingExpoDecision, expoSessions, isExpoCwd, type ExpoRound } from "./expo.ts";
import { forgetPanes, listed, paneSnapshot, paneSnapshotAsync, readPaneSnapshot, repanes, servePanes, type Reading as PaneReading } from "./panes.ts";
import { machineOfPidDomain, machineRunning, namesAHost, onMac, onMachine } from "./machine.ts";
import { activeHost, hostRows } from "./host-rows.ts";
import { wakeNotice, type FailedWake } from "./wake-launch.ts";
import { firstLaunchNotice, type FirstLaunch } from "./first-launch.ts";
import { hostPhaseDetail, inspectHosts, isHost, type HostState, type MachineProblem, type SlowHost } from "./session-host.ts";
import { allRecords, expectsHostExit, harnessOfRecord, type SessionRecord } from "./session-record.ts";
import { lostToBringBack, matchRecords, passeLineage, stepOf, unseenRecords, wentWords } from "./record-rows.ts";
import { restartWords, type Restart } from "./rowmenu.ts";
import type { LineBucket as Bucket, LineGone as Gone, LineRequest as RequestDetails, LineSession as Session, OnScreen, Pane, SessionRecord as Record_ } from "./plugin-api.ts";
export type { Bucket, Gone, RequestDetails, Session, OnScreen, Record_ };

const exec = promisify(execFile);

export const warningMargin = 20_000;
export const ceiling = defaultConfig.handoffLimit - warningMargin;

export function fullCeiling(handoffLimit = defaultConfig.handoffLimit): number {
  return Math.max(1, handoffLimit - warningMargin);
}

export function tooFull(context: number | undefined, limit = ceiling): boolean {
  return context !== undefined && context >= limit;
}


export type { Agent } from "./agent.ts";

export type Status = "busy" | "shell" | "waiting" | "idle" | "starting" | (string & {});

export const buckets: Bucket[] = ["needsYou", "idle", "working", "noWindow"];

export const bucketTitle: Record<Bucket, string> = {
  needsYou: "needs you",
  idle: "idle",
  working: "working",
  noWindow: "no window",
};

function passConfig() {
  try { return loadPassConfig(); }
  catch { return defaultConfig; }
}

export type ParkedRow = Parked & { address?: string; taskId?: string; pr?: Pr; prs?: Pr[]; ticket?: Ticket; workflowPhase?: string; workflow?: Session["workflow"]; waitGroup?: string; waitText?: string; waitStalled?: string };
export type LineWaitGroup = { id: string; title: string };


export type Line = {
  hostFacts?: Record<string, HostState>;
  slowHosts?: SlowHost[];
  machineProblems?: MachineProblem[];
  sessions: Session[];
  onScreen?: OnScreen;
  expos?: Session[];
  gone: Gone[];
  firstLaunches?: FirstLaunch[];
  failedWakes?: FailedWake[];
  parked: ParkedRow[];
  scheduled: ParkedRow[];
  waitGroups?: LineWaitGroup[];
  scannedAt: number;
  readAge?: number;
  loading?: boolean;
  readProblem?: string;
};

export type ScanArgs = [showing?: string | null];

export function scan(...args: ScanArgs): Line {
  return readLine(processTable(), paneSnapshot(), ...args);
}

export async function scanAsync(...args: ScanArgs): Promise<Line> {
  const [processes, paneReading] = await Promise.all([processTableAsync(), paneSnapshotAsync()]);
  return readLine(processes, paneReading, ...args);
}

export async function patientLine(budgetMs: number): Promise<Line> {
  stale();
  const [processes, panes] = await Promise.all([processTableAsync(), paneSnapshotAsync()]);
  return withLinks(await workerLine({ processes, panes, args: [] }, () => {}, budgetMs));
}

export type LineReading = {
  startedAt: number;
  current(): boolean;
  tmuxUp: boolean;
  scan(...args: ScanArgs): Line;
  scanned?: { key: string; line: Line };
};

export type LineScan = { processes: Processes; panes: PaneReading; args: ScanArgs };

export type ScanElsewhere = {
  args(): ScanArgs;
  scan(input: LineScan, signal?: AbortSignal): Promise<Line>;
};

export function scanKey(args: ScanArgs): string {
  return JSON.stringify(args.map((arg) => arg ?? null));
}

export async function readLineSnapshot(signal?: AbortSignal, elsewhere?: ScanElsewhere): Promise<LineReading> {
  const mine = epoch;
  const startedAt = Date.now();
  const [processes, pane] = await Promise.all([readProcessSnapshot(signal), readPaneSnapshot(signal)]);
  const current = () => mine === epoch && pane.current() && !signal?.aborted && Date.now() - startedAt <= readOldMs;
  const args = elsewhere?.args();
  const scanned = elsewhere && args && current()
    ? { key: scanKey(args), line: withLinks({ ...await elsewhere.scan({ processes, panes: pane.reading, args }, signal), readAge: undefined }) }
    : undefined;
  return {
    startedAt,
    current,
    tmuxUp: pane.reading.knownBackends?.has("tmux") ?? false,
    scan: (...args) => ({ ...readLine(processes, pane.reading, ...args), readAge: undefined }),
    ...(scanned ? { scanned } : {}),
  };
}

export function lineOf({ processes, panes, args }: LineScan): Line {
  return readRows(processes, panes, ...args);
}

export async function workerLine({ processes, panes, args }: LineScan, phase: (name: string) => void, budgetMs = spawnMs): Promise<Line> {
  phase("session records");
  const sessionRecords = allRecords();
  const hosts = sessionRecords.filter(activeHost).map(record => record.run.pane);
  phase("host status");
  const { states, slow, problems } = await inspectHosts(hosts, undefined, budgetMs);
  phase("session rows");
  const line = readRows(processes, panes, args[0], sessionRecords, address => states.get(address)!);
  return { ...line, ...(slow.length ? { slowHosts: slow } : {}), ...(problems.length ? { machineProblems: problems } : {}) };
}

export function withLinks(line: Line): Line {
  const linked = <T extends { cwd: string; sessionId: string }>(row: T) =>
    ({ ...row, ...linksFor(row), ticket: ticketOf(row.cwd) });
  return {
    ...line,
    sessions: line.sessions.map(linked),
    ...(line.expos ? { expos: line.expos.map(linked) } : {}),
    parked: line.parked.map(linked),
    scheduled: line.scheduled.map(linked),
  };
}

function readLine(...args: Parameters<typeof readRows>): Line {
  return withLinks(readRows(...args));
}

function readRows(
  processes: Processes,
  paneReading: PaneReading,
  showing: string | null = null,
  sessionRecords = allRecords(),
  inspect?: (address: string) => HostState,
): Line {
  const livePanes = paneReading.live;
  const waiting = queue();
  const roots = new Map<string, string>();
  const taskFor = (cwd: string) => {
    if (!roots.has(cwd)) roots.set(cwd, taskOf(cwd));
    return roots.get(cwd)!;
  };
  const raw = [...harnesses().values()].flatMap(plugin =>
    withMachineRecords(plugin.records?.() ?? [], processes, paneReading.panes, machineOfPidDomain, plugin.model.id)
      .map(row => ({ ...row, agent: plugin.model.id })));
  const hosted = hostRows(sessionRecords, raw, inspect);
  const hostMembers = [...hosted.rows.values()];
  const processKey = (r: { machine?: string; pid: number; sessionId: string }) => `${r.machine ?? ""}\0${r.pid}\0${r.sessionId}`;
  const hostPids = new Set(hostMembers.map(h => processKey(h.row)));
  const everything = [...raw.filter(r => !hostPids.has(processKey(r))), ...hostMembers.filter(h => !byFile(h.record.agent)).map(h => ({ ...h.row, agent: h.record.agent }))];
  const activeJournalPaths = new Set(hosted.transcripts);
  const journals = [
    ...[...harnesses().values()].filter(plugin => plugin.resumeBy === "transcript").flatMap(plugin =>
      journalSessions(processes, paneReading.panes, plugin, activeJournalPaths).map(row => {
        const original = plugin.legacyAgent && sessionRecords.find(record => record.agent === plugin.legacyAgent &&
          record.harnessId === row.sessionId && record.run.pane === row.address && record.run.worktree === row.cwd);
        return { ...row, agent: original ? original.agent : plugin.model.id };
      })),
    ...hostMembers.filter(h => byFile(h.record.agent)).map(h => ({ ...h.row, agent: h.record.agent })),
  ];
  releaseInactiveJournals(activeJournalPaths);
  const expoRounds = expoRoundsAmong([...everything, ...journals]);
  const all = everything.filter((record) => !expoRounds.has(record.sessionId));
  const paneOfPid = new Map(paneReading.panes.flatMap((pane) => pane.pid ? [[pane.pid, pane.target] as const] : []));
  const paneOf = (record: Record_) => record.tmux ?? ownerOf(processes.parents, paneOfPid, record.pid);
  const inAPane = (record: Record_) => livePanes === undefined || paneOf(record) !== undefined;
  const isLive = (r: Record_ & { agent: string }) => (r.tmux && hosted.rows.get(r.tmux)?.record.agent === r.agent && hosted.rows.get(r.tmux)?.row.pid === r.pid) || alive(r, processes);
  const liveExpos = everything.filter((record) => {
    const round = expoRounds.get(record.sessionId);
    return round && !round.routed && isLive(record) && inAPane(record);
  });
  const live = all.filter((r) => isLive(r) && inAPane(r));
  const activeJournals = journals.filter((record) => !expoRounds.has(record.sessionId));
  const journalExpos = journals.filter((record) => expoRounds.get(record.sessionId)?.routed === false);
  const localPid = (r: { machine?: string; tmux?: string; address?: string }) => !(r.machine && isHost(r.tmux ?? r.address));
  const owners = sessionOwners([...live, ...liveExpos].filter(localPid), [...activeJournals, ...journalExpos].filter(localPid));
  const machineTasks = machineOwners([...live, ...liveExpos, ...activeJournals, ...journalExpos], taskFor);
  const known = new Set([...live, ...liveExpos, ...activeJournals, ...journalExpos].map((record) => record.sessionId));
  const tagged = taggedSenders(known);
  const senderOf = (entry: Waiting) => tagged(entry.session) ?? askOf(entry.source)?.sessionId ?? ownerOf(processes.parents, owners, (entry.client ?? entry.pid)) ?? machineOwner(machineTasks, entry.task);
  const queued = bySession(waiting, senderOf);
  const openRequests = requestsBySession(waiting, senderOf);
  const parents = new Set(processes.parents.values());
  const head = showing ? waiting.find((t) => t.url === showing) : undefined;
  const shown = head ? senderOf(head) : undefined;

  const paneRecords = sessionRecords.filter(r => !isHost(r.run.pane));
  const matched = matchRecords(paneRecords);
  const lineage = passeLineage(paneRecords, processes);

  const found = [
    ...[...live, ...liveExpos].map((record) => ({
      journal: false as const,
      agent: record.agent,
      record,
      said: conversationTail(record.agent, record.sessionId, record.cwd),
    })),
    ...[...activeJournals, ...journalExpos].map((record) => ({ journal: true as const, agent: record.agent, record, said: record.tail })),
  ];

  const config = passConfig();
  const rowCeiling = fullCeiling(config.handoffLimit);
  const described = found.map(({ journal, agent, record, said }): Session => {
    const place = location(record.cwd);
    const task = taskFor(record.cwd);
    const inQueue = queued.get(record.sessionId);
    const status = statusOf(record.status);
    const pane = journal ? record.address ?? ownerOf(processes.parents, paneOfPid, record.pid) : paneOf(record);
    const hostRecord = pane && hosted.rows.get(pane)?.record;
    const host = hostRecord ? hosted.facts[hostRecord.id] : undefined;
    const stranded = !host && pane !== undefined && listed(paneReading, pane) === false && startedBefore(processes.startedAt?.get(record.pid), paneReading.takenAt);
    const waitingFor = "waitingFor" in record ? record.waitingFor : undefined;
    const driver = journal ? record.driver : undefined;
    const childProcess = journal ? (driver || record.machine ? record.childProcess === true : parents.has(record.pid)) : undefined;
    const backgroundJob = journal ? status === "idle" && childProcess === true : status === "shell";

    const request: RequestDetails | undefined = inQueue
      ? {
          ...(inQueue.hasDoneAsk && { hasDoneAsk: true }),
          ...(inQueue.onlyDoneAsk && { onlyDoneAsk: true }),
          queued: inQueue.name,
          round: inQueue.id,
          document: inQueue.id ? requestTitle(inQueue.id) : undefined,
          source: inQueue.source,
          since: inQueue.since,
          onScreen: shown === record.sessionId,
        }
      : undefined;

    const unread = answersUnread(agent, record.sessionId, openRequests.get(record.sessionId) ?? [], said.spokeAt);

    const sessionRecord = hostRecord || matched.of({ agent, sessionId: record.sessionId, pid: record.pid, cwd: record.cwd });
    const step = stepOf(sessionRecord, agent);
    const relaunching = step.restarting;
    const leaving = step.moving;
    const started = step.handingOff;
    const settled = bucketOf(status, request !== undefined, stranded, backgroundJob || !!started || !!leaving);
    const stalled = settled === "idle" ? step.stalled : undefined;
    const bucket = stalled ? "needsYou" : settled;
    const parking = step.parking ?? false;
    const scheduling = step.scheduling ?? false;
    const waitStep = step.waitStep;
    const archiving = step.archiving ?? false;
    const closing = step.closing ?? false;
    return {
      agent,
      ...(driver ? { driver } : {}),
      pid: record.pid,
      sessionId: record.sessionId,
      cwd: record.cwd,
      name: record.name ?? "?",
      named: nameOf(task),
      repo: place.repo,
      worktree: place.worktree,
      status,
      statusUpdatedAt: record.statusUpdatedAt,
      startedAt: record.startedAt,
      address: stranded ? undefined : pane,
      pane,
      waitingFor,
      request,
      ...(unread.length ? { unread } : {}),
      first: priority(task),
      lastWords: said.lastWords,
      steps: said.steps,
      context: said.context,
      model: said.model,
      provider: said.provider,
      effort: said.effort,
      ...(said.cacheLifeMs === undefined ? {} : { cacheLifeMs: said.cacheLifeMs }),
      tooFull: tooFull(said.context, rowCeiling),
      childProcess,
      backgroundJob,
      restarting: relaunching,
      ...(step.pendingRestart && { pendingRestart: step.pendingRestart }),
      moving: leaving,
      handingOff: started,
      parking,
      scheduling,
      ...(waitStep ? { waitStep } : {}),
      archiving,
      ...(closing ? { closing } : {}),
      ...(stalled ? { stalled } : {}),
      bucket,
      since: request?.since ?? record.statusUpdatedAt,
      ...(host ? { host } : {}),
      detail: stalled ? stalledDetail(stalled, closing) : detailOf(bucket, status, request, waitingFor, step.pendingRestart, leaving, started, waitStep ?? (scheduling ? "schedule" : parking ? "park" : undefined), closing ? "close" : archiving ? "archive" : undefined, backgroundJob),
      ...expoOf(expoRounds.get(record.sessionId), record.sessionId),
      ...(record.machine ? { machine: record.machine, ...(!journal ? { record: record.file } : {}) } : {}),
      ...(sessionRecord ? { recordId: sessionRecord.id, taskId: sessionRecord.task, origin: sessionRecord.origin } : {}),
    };
  });
  const unseen = unseenRecords(matched.unmatched().filter(lineage.started), processes).map((one) => unseenRow(one, taskFor(one.run.worktree), queued.get(one.harnessId ?? "")));
  const ours = described.filter((session) => !session.expo && (session.host || lineage.owns(session, matched.running.find((one) => one.id === session.recordId))));
  const sessions = [...ours, ...unseen];
  const busyTasks = new Set([...ours.map((session) => taskFor(session.cwd)), ...matched.running.filter(lineage.started).map((one) => taskFor(one.run.worktree))]);
  const firstLaunches: FirstLaunch[] = [];
  const failedWakes: FailedWake[] = [];
  const hostNotices: Gone[] = sessionRecords.flatMap(record => {
    const state = hosted.facts[record.id] ?? record.run.hostExit;
    if (!state || hosted.rows.has(record.run.pane!)) return [];
    if (record.run.wake) {
      const wake = wakeNotice(record, state, sessionRecords);
      if (wake) {
        failedWakes.push(wake);
        return [];
      }
    }
    if (state.phase === "launch-error" && sessionRecords.some(other => other.run.worktree === record.run.worktree && other.run.startedAt > record.run.startedAt)) return [];
    const first = firstLaunchNotice(record, state, sessionRecords);
    if (first) {
      if (first !== "skip") firstLaunches.push(first);
      return [];
    }
    if (!hosted.facts[record.id] && Date.now() - record.since >= 60_000) return [];
    if (state.phase === "ended" && expectsHostExit(record)) return [];
    const cwd = record.run.worktree;
    return [{ agent: record.agent, sessionId: record.id, cwd, name: "?", ...location(cwd), status: state.phase, seenAt: record.since, went: hostPhaseDetail(state), hostNotice: true, ...(record.run.pane ? { pane: record.run.pane } : {}) }];
  });
  const gone = [...hostNotices, ...lostToBringBack(sessionRecords, busyTasks, taskFor).map(recordRow)].sort((a, b) => b.seenAt - a.seenAt);
  const expos = described.filter((session) => session.expo);

  sessions.sort((a, b) => a.bucket === b.bucket
    ? newestFirst(a.since, b.since)
    : buckets.indexOf(a.bucket) - buckets.indexOf(b.bucket));
  const mine = new Set(sessions.map((session) => slug(taskFor(session.cwd))));
  const parkedRecords = new Map(sessionRecords.filter(record => record.state === "parked").map(record => [record.id, record]));
  const now = Date.now();
  const parkedRows = settledParks().filter(row => !mine.has(row.key)).map(row => {
    const record = row.recordId ? parkedRecords.get(row.recordId) : undefined;
    return record ? { ...row, address: record.run.pane, taskId: record.task } : row;
  });
  const sender = [...ours, ...expos].find((session) => session.sessionId === shown);
  return {
    sessions,
    ...(Object.keys(hosted.facts).length ? { hostFacts: hosted.facts } : {}),
    ...(head ? { onScreen: onScreenOf(head, sender?.sessionId) } : {}),
    expos,
    gone,
    ...(failedWakes.length ? { failedWakes } : {}),
    ...(firstLaunches.length ? { firstLaunches } : {}),
    ...placeWaits(parkedRows, waitingPlugin(), now),
    scannedAt: now,
    readAge: readAge(),
  };
}

export function placeWaits(rows: readonly ParkedRow[], wait: PluginWaiting | undefined, now: number): Pick<Line, "parked" | "scheduled" | "waitGroups"> {
  const placed = rows.map((row): ParkedRow => {
    const { waitGroup: _group, waitText: _text, waitStalled: _stalled, ...plain } = row;
    const waitGroup = wait && plain.wake ? wait.groupOf(plain) : undefined;
    if (!wait || !waitGroup) return plain;
    const waitStalled = wait.stalledText(plain, now);
    return { ...plain, waitGroup, waitText: wait.rowText(plain), ...(waitStalled ? { waitStalled } : {}) };
  });
  return {
    parked: placed.filter(row => row.waitGroup === undefined),
    scheduled: placed.filter(row => row.waitGroup !== undefined),
    ...(wait ? { waitGroups: wait.groups.map(({ id, title }) => ({ id, title })) } : {}),
  };
}

function newestFirst(a: number | undefined, b: number | undefined): number {
  const left = a ?? Infinity;
  const right = b ?? Infinity;
  if (left === right) return 0;
  return left > right ? -1 : 1;
}

function unseenRow(record: SessionRecord, task: string, inQueue: (Waiting & { since?: number }) | undefined): Session {
  const starting = record.state === "starting";
  const notSeenSince = record.differences?.["not-in-scan"] ?? record.since;
  const request: RequestDetails | undefined = inQueue
    ? { queued: inQueue.name, round: inQueue.id, document: inQueue.id ? requestTitle(inQueue.id) : undefined, source: inQueue.source, since: inQueue.since, onScreen: false }
    : undefined;
  return {
    agent: record.agent,
    pid: record.run.pid!,
    sessionId: record.harnessId ?? `record:${record.id}`,
    cwd: record.run.worktree,
    name: "?",
    named: nameOf(task),
    ...location(record.run.worktree),
    status: starting ? "starting" : "unseen",
    startedAt: record.run.startedAt,
    ...(record.run.pane ? { pane: record.run.pane } : {}),
    ...(request ? { request } : {}),
    first: priority(task),
    steps: [],
    ...(record.model ? { model: record.model } : {}),
    ...(record.effort ? { effort: record.effort } : {}),
    tooFull: false,
    ...stepOf(record, record.agent),
    bucket: "working",
    since: notSeenSince,
    detail: starting ? "starting up" : `the scan has not seen it since ${when(notSeenSince)}`,
    ...(record.run.machine ? { machine: record.run.machine } : {}),
    unseen: true,
    recordId: record.id,
    taskId: record.task,
    origin: record.origin,
  };
}

export function recordRow(record: SessionRecord): Gone {
  const sessionId = record.harnessId!;
  const cwd = record.run.worktree;
  const savedModel = models.find(model => model.agent === record.agent && model.id === record.model)?.spec ?? record.model;
  const said = byFile(record.agent) ? journalSaid(savedModel, record.transcript ?? conversationFile(record.agent, sessionId, cwd)) : conversationTail(record.agent, sessionId, cwd, record.transcript);
  return {
    sessionId,
    agent: record.agent,
    cwd,
    name: "?",
    ...location(cwd),
    status: "gone",
    seenAt: record.since,
    startedAt: record.run.startedAt,
    lastWords: said.lastWords,
    model: said.model ?? savedModel,
    provider: said.provider,
    effort: said.effort ?? record.effort,
    ...(record.restoreProblem ? { why: record.restoreProblem } : {}),
    record: record.id,
    ...(record.reason ? { went: wentWords(record.reason) } : {}),
    lostAt: record.since,
  };
}

function journalSaid(model: string | undefined, file?: string): { lastWords?: string; model?: string; provider?: string; effort?: string } {
  const slash = model?.indexOf("/") ?? -1;
  const tail = file ? journalTail(file) : undefined;
  return {
    lastWords: tail?.lastWords, effort: tail?.effort,
    ...(tail?.model ? { model: tail.model, provider: tail.provider } : model && slash > 0 ? { provider: model.slice(0, slash), model: model.slice(slash + 1) } : { model }),
  };
}

function statusOf(raw: string | undefined): Status {
  return raw === undefined || raw === "" ? "starting" : raw;
}

function startedBefore(processStartedAt: number | undefined, readingTakenAt: number | undefined): boolean {
  return processStartedAt !== undefined && readingTakenAt !== undefined && processStartedAt < readingTakenAt;
}

function stalledDetail(stalled: Stalled, closing: boolean): string {
  return stalled === "missing"
    ? `the ${closing ? "close" : "archive"} request did not reach it — ask again from its menu`
    : "stopped without running passe archive — ask again from its menu";
}

function bucketOf(status: string, hasRequest: boolean, stranded: boolean, stillGoing: boolean): Bucket {
  if (stranded) return "noWindow";
  if (hasRequest) return "needsYou";
  if (status === "waiting") return "needsYou";
  return status === "idle" && !stillGoing ? "idle" : "working";
}

function detailOf(
  bucket: Bucket,
  status: string,
  request: RequestDetails | undefined,
  waitingFor: string | undefined,
  restarting: Restart | undefined,
  moving: TaskChoice | undefined,
  handingOff: Agent | undefined,
  stopping: "park" | "schedule" | WaitStep | undefined,
  leavingTree: "archive" | "close" | undefined,
  backgroundJob: boolean,
): string {
  if (handingOff) return `handing off to ${agentName(handingOff)}`;
  if (leavingTree === "close") return request ? "closing — answer its request first" : "writing its handoff, then it goes to the bin";
  if (leavingTree === "archive") return request ? "archiving — answer its request first" : "writing its handoff, then its worktree goes";
  if (typeof stopping === "object") return request ? `${stopping.label.toLowerCase()} — answer its request first` : stopping.doing;
  if (stopping === "schedule") return request ? "scheduling — answer its request first" : "writing its handoff and wake condition, then it stops";
  if (stopping === "park") return request ? "parking — answer its request first" : "writing its handoff, then it stops";
  const soon = moving
    ? ` · moving to ${agentName(moving)} once you answer`
    : restarting
      ? ` · restarting ${restartWords(restarting)}${request ? " once you answer" : ""}`
      : "";
  if (bucket === "noWindow") {
    if (request) return "window gone — request still waiting";
    return "window gone — still running";
  }
  if (bucket === "needsYou") {
    if (request) return `${requestDetail(request.document)}${soon}`;
    return waitingFor ? `prompt up — ${waitingFor}${soon}` : `prompt up in its pane${soon}`;
  }
  if (moving) return `handing off to ${agentName(moving)}`;
  if (bucket === "idle") return idleDetail;
  if (status === "busy") return `${midTurnDetail}${soon}`;
  if (backgroundJob) return `${backgroundJobDetail}${soon}`;
  if (status === "shell") return `${shellDetail}${soon}`;
  if (status === "starting") return `${startingDetail}${soon}`;
  if (status === "running" || status === "stopping") return `${status}${soon}`;
  return `status ${status}`;
}

export function location(cwd: string): { repo?: string; worktree: string } {
  const parts = cwd.split("/").filter((p) => p.length > 0);
  const trees = parts.indexOf("worktrees");
  if (trees >= 0 && trees + 2 < parts.length) {
    return { repo: parts[trees + 1], worktree: parts[trees + 2] };
  }
  const repos = parts.indexOf("repos");
  if (repos >= 0 && parts.length === repos + 3) {
    return { repo: parts[repos + 1], worktree: parts[repos + 2] };
  }
  return { worktree: parts[parts.length - 1] ?? cwd };
}


function alive(record: Record_, processes: Processes): boolean {
  return record.machine ? record.live === true : isItsProcess(record.sessionId, processes.args.get(record.pid), record.agent);
}

export function withMachineRecords(all: Record_[], processes: Processes, panes: readonly Pane[], machineOf: (pidDomain: string | undefined) => string | undefined = machineOfPidDomain, agent = legacyAgent(undefined)): Record_[] {
  const mac = all.filter((record) => !namesAHost(record.pidDomain));
  const byMachine = new Map<string, Record_[]>();
  for (const record of all) {
    if (!namesAHost(record.pidDomain)) continue;
    const machine = machineOf(record.pidDomain);
    if (machine) byMachine.set(machine, [...(byMachine.get(machine) ?? []), record]);
  }
  return [...mac, ...[...byMachine].flatMap(([machine, records]) => recordsOn(machine, records, processes, panes, agent))];
}

function recordsOn(machine: string, records: Record_[], processes: Processes, panes: readonly Pane[], agent: string): Record_[] {
  const there = records.map((record) => ({ ...record, cwd: onMac(machine, record.cwd), machine }));
  const inPanes = panes.flatMap((pane) => {
    const args = pane.pid ? processes.args.get(pane.pid) : undefined;
    return pane.pid && args && pane.cwd && onMachine(pane.cwd)?.machine === machine && machineRunning(args, agent) === machine
      ? [{ pane, pid: pane.pid, words: new Set(args.split(/\s+/)) }] : [];
  });
  const newest = (records: Record_[]) => [...records].sort((a, b) => b.seenAt - a.seenAt)[0];
  const matched = new Map<Record_, (typeof inPanes)[number]>();
  const unmatched: typeof inPanes = [];
  for (const one of inPanes) {
    const record = newest(there.filter((r) => !matched.has(r) && one.words.has(r.sessionId)));
    if (record) matched.set(record, one);
    else unmatched.push(one);
  }
  for (const one of unmatched) {
    if (unmatched.filter((other) => other.pane.cwd === one.pane.cwd).length > 1) continue;
    const record = newest(there.filter((r) => !matched.has(r) && r.cwd === one.pane.cwd));
    if (record) matched.set(record, one);
  }
  return there.map((record) => {
    const one = matched.get(record);
    return one ? { ...record, pid: one.pid, tmux: one.pane.target, live: true } : { ...record, live: false };
  });
}

function machineOwners(sessions: readonly { cwd: string; sessionId: string; machine?: string }[], taskFor: typeof taskOf): Map<string, string | undefined> {
  const out = new Map<string, string | undefined>();
  for (const session of sessions) {
    if (!session.machine) continue;
    const task = taskFor(session.cwd);
    out.set(task, out.has(task) ? undefined : session.sessionId);
  }
  return out;
}

function taggedSenders(known: ReadonlySet<string>): (record: string | undefined) => string | undefined {
  const harnesses = new Map<string, string | undefined>();
  return (record) => {
    if (record === undefined) return undefined;
    if (!harnesses.has(record)) harnesses.set(record, harnessOfRecord(record));
    const harness = harnesses.get(record);
    return harness !== undefined && known.has(harness) ? harness : undefined;
  };
}

function machineOwner(owners: Map<string, string | undefined>, task: string | undefined): string | undefined {
  return task === undefined ? undefined : owners.get(task);
}

function expoRoundsAmong(all: readonly { cwd: string }[]): Map<string, ExpoRound> {
  if (!all.some((record) => isExpoCwd(record.cwd))) return new Map();
  return expoSessions();
}

function expoOf(round: ExpoRound | undefined, sessionId: string): Pick<Session, "expo"> {
  if (!round) return {};
  const { dir, task, unrouted } = round;
  return { expo: { dir, task, unrouted, ...(awaitingExpoDecision(dir, sessionId) && { feedback: true }) } };
}

function priority(task: string): boolean | undefined {
  const queue = requestSource()?.queue;
  return queue?.flip ? queue.marked?.(task) : undefined;
}

function onScreenOf(head: Waiting, sessionId: string | undefined): OnScreen {
  const card = askOf(head.source)?.kind;
  return {
    document: head.id ? requestTitle(head.id) : head.name,
    task: head.task,
    ...(sessionId ? { sessionId } : {}),
    ...(card ? { card } : {}),
  };
}

function bySession(waiting: Waiting[], senderOf: (entry: Waiting) => string | undefined) {
  const out = new Map<string, Waiting & { since: number; hasDoneAsk: boolean; onlyDoneAsk: boolean }>();
  for (const entry of waiting) {
    const session = senderOf(entry);
    if (session === undefined) continue;
    const previous = out.get(session);
    const ask = askOf(entry.source);
    const done = ask?.kind === "done" && ask.sessionId === session;
    out.set(session, { ...entry, since: entry.at, hasDoneAsk: done || !!previous?.hasDoneAsk, onlyDoneAsk: done && !previous });
  }
  return out;
}

function requestsBySession(waiting: Waiting[], senderOf: (entry: Waiting) => string | undefined): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const entry of waiting) {
    const session = senderOf(entry);
    if (session === undefined || entry.id === undefined) continue;
    out.set(session, [...out.get(session) ?? [], entry.id]);
  }
  return out;
}

function answersUnread(agent: Agent, sessionId: string, open: string[], spokeAt: number | undefined): string[] {
  try {
    return unreadAnswers({ agent, sessionId }, open, spokeAt);
  } catch {
    return [];
  }
}

export type Processes = {
  parents: Map<number, number>;
  args: Map<number, string>;
  startedAt?: Map<number, number>;
  takenAt?: number;
};

const psArgs = ["-Ao", "pid=,ppid=,stat=,etime=,args="];
const spawnMs = 5_000;
const noProcesses = (): Processes => ({
  parents: new Map(),
  args: new Map(),
  startedAt: new Map(),
});

let lastProcesses: Processes | undefined;
let serving = false;

function processTable(): Processes {
  if (serving && lastProcesses) return lastProcesses;
  try {
    return readProcesses(
      execFileSync("/bin/ps", psArgs, { encoding: "utf8", maxBuffer: 8 << 20, timeout: spawnMs, killSignal: "SIGKILL" }),
    );
  } catch {
    return noProcesses();
  }
}

async function processTableAsync(): Promise<Processes> {
  try {
    return await readProcessSnapshot();
  } catch {
    return noProcesses();
  }
}

async function readProcessSnapshot(signal?: AbortSignal): Promise<Processes> {
  const takenAt = Date.now();
  const { stdout } = await exec("/bin/ps", psArgs, {
    encoding: "utf8",
    maxBuffer: 8 << 20,
    timeout: spawnMs,
    killSignal: "SIGKILL",
    signal,
  });
  return { ...readProcesses(stdout), takenAt };
}

let epoch = 0;
let inFlight: Promise<void> | undefined;
let readAt = Date.now();

const readDeadlineMs = 6_500;
export const readOldMs = 6_000;

export function readAge(now = Date.now()): number | undefined {
  const age = now - readAt;
  return age > readOldMs ? age : undefined;
}

export async function reread(): Promise<void> {
  if (inFlight) return inFlight;
  const mine = ++epoch;
  const scan = (async () => {
    const [table, paneReading] = await Promise.all([processTableAsync(), repanes()]);
    if (mine !== epoch) return;
    lastProcesses = table;
    serving = true;
    servePanes(paneReading);
    readAt = Date.now();
  })();
  scan.catch(() => {});

  const ours: Promise<void> = new Promise((done) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (inFlight === ours) inFlight = undefined;
      done();
    };
    const timer = setTimeout(() => {
      if (settled) return;
      epoch++;
      finish();
    }, readDeadlineMs);
    timer.unref?.();
    void scan.then(finish, finish);
  });
  inFlight = ours;
  return ours;
}

export function stale(): void {
  epoch++;
  serving = false;
  lastProcesses = undefined;
  forgetPanes();
}


export function readProcesses(out: string): Processes {
  const parents = new Map<number, number>();
  const args = new Map<number, string>();
  const startedAt = new Map<number, number>();

  for (const row of out.split("\n")) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s*(.*)$/.exec(row);
    if (!m) continue;
    const pid = Number(m[1]);
    const timed = /^\s*((?:\d+-)?(?:\d+:){1,2}\d+)\s+(.*)$/.exec(m[4]);
    const command = timed?.[2] ?? m[4];
    parents.set(pid, Number(m[2]));
    args.set(pid, command);
    const elapsed = timed ? elapsedMs(timed[1]) : undefined;
    if (elapsed !== undefined) startedAt.set(pid, Date.now() - elapsed);
  }
  return { parents, args, startedAt };
}

function elapsedMs(value: string): number | undefined {
  const [clock, days = "0"] = value.split("-").reverse();
  if (!clock) return undefined;
  const parts = clock.split(":").map(Number);
  if (parts.some((part) => !Number.isFinite(part))) return undefined;
  const seconds = parts.reduce((total, part) => total * 60 + part, 0) + Number(days) * 86_400;
  return seconds * 1_000;
}

export function isItsProcess(sessionId: string, args: string | undefined, agent?: string): boolean {
  if (args === undefined) return false;
  if (args.includes(sessionId)) return true;
  if (agent) return harnesses().get(agent)?.matches(args) ?? false;
  return [...harnesses().values()].some(plugin => plugin.resumeBy === "id" && plugin.matches(args));
}

export function sessionOwners(
  indexed: readonly { pid: number; sessionId: string }[],
  journal: readonly { pid: number; sessionId: string }[],
): Map<number, string> {
  return new Map([...indexed, ...journal].map((session) => [session.pid, session.sessionId]));
}

export function ownerOf(
  parents: Map<number, number>,
  owners: Map<number, string>,
  pid: number,
): string | undefined {
  let current = pid;
  for (let i = 0; i < 40; i++) {
    const owner = owners.get(current);
    if (owner !== undefined) return owner;
    const parent = parents.get(current);
    if (parent === undefined || parent <= 1) return undefined;
    current = parent;
  }
  return undefined;
}

export function inBucket(line: Line, bucket: Bucket): Session[] {
  return line.sessions.filter((s) => s.bucket === bucket);
}

export function menuBarTitle(line: Line): string {
  const requests = line.sessions.filter((s) => s.request !== undefined).length;
  return requests === 0 ? "" : ` ${requests}`;
}

export function groups(line: Line): { bucket: Bucket; sessions: Session[] }[] {
  return buckets
    .map((bucket) => ({ bucket, sessions: inBucket(line, bucket) }))
    .filter((g) => g.sessions.length > 0);
}

export function clock(at: number): string {
  return new Date(at).toTimeString().slice(0, 8);
}

function prNumbers(row: { pr?: Pr; prs?: Pr[] }): string {
  return (row.prs ?? (row.pr ? [row.pr] : [])).map(pr => `  #${pr.number}`).join("");
}

export function plainText(line: Line): string {
  const waiting = inBucket(line, "needsYou").length;
  const lines = [
    `PASSE ${clock(line.scannedAt)} — ${line.sessions.length} sessions, ${waiting} need you`,
  ];
  if (line.readAge !== undefined) {
    lines.push(`  NOT READ FOR ${ago(line.readAge)} — what follows is that old`);
  }

  for (const group of groups(line)) {
    lines.push("", bucketTitle[group.bucket].toUpperCase());
    for (const session of group.sessions) {
      const repo = session.repo ? ` (${session.repo})` : "";
      const agent = byFile(session.agent) ? `  ${session.driver ?? session.agent}` : "";
      const pr = prNumbers(session) + (session.ticket ? `  ${session.ticket.key}` : "");
      const age =
        session.since === undefined ? "" : `  ${ago(line.scannedAt - session.since)}`;
      const first = session.first ? "  first" : "";
      const tree = session.named ? `  ${session.worktree}` : "";
      const context =
        session.context === undefined ? "" : `  ${Math.round(session.context / 1000)}k`;
      lines.push(
        `  ${session.named ?? session.worktree}${repo}${tree}${agent}${pr}${first}${context}  ${session.detail}${age}`,
      );
      for (const words of (session.lastWords ?? "").split("\n").filter(Boolean)) {
        lines.push(`    > ${words}`);
      }
      for (const step of session.steps) {
        const at = step.at === undefined ? "" : ago(line.scannedAt - step.at);
        lines.push(`    ${step.running ? "▸" : "·"} ${at.padStart(4)}  ${step.label}`);
      }
    }
  }

  const wait = waitingPlugin();
  for (const group of wait?.groups ?? []) {
    const rows = line.scheduled.filter((one) => one.waitGroup === group.id);
    if (rows.length === 0) continue;
    lines.push("", `${group.id.toUpperCase()} — ${rows.length} ${group.print}`);
    for (const one of rows) {
      const repo = one.repo ? ` (${one.repo})` : "";
      const agent = byFile(one.agent) ? `  ${one.agent}` : "";
      const pr = prNumbers(one) + (one.ticket ? `  ${one.ticket.key}` : "");
      lines.push(`  ${one.worktree}${repo}${agent}${pr}  stopped ${ago(line.scannedAt - one.parkedAt!)} ago`);
      if (one.workflowPhase) lines.push(`    ${one.workflowPhase}`);
      lines.push(`    ${wait?.printLine(one, line.scannedAt)}`);
      if (one.note) lines.push(`    > ${one.note}`);
    }
  }

  if (line.parked.length > 0) {
    lines.push("", `PARKED — ${line.parked.length} to bring back`);
    for (const one of line.parked) {
      const repo = one.repo ? ` (${one.repo})` : "";
      const agent = byFile(one.agent) ? `  ${one.agent}` : "";
      const pr = prNumbers(one) + (one.ticket ? `  ${one.ticket.key}` : "");
      lines.push(`  ${one.worktree}${repo}${agent}${pr}  parked ${ago(line.scannedAt - one.parkedAt!)} ago`);
      if (one.workflowPhase) lines.push(`    ${one.workflowPhase}`);
      if (one.note) lines.push(`    > ${one.note}`);
    }
  }

  if (line.firstLaunches?.length) {
    lines.push("", "FIRST LAUNCH NOT CONFIRMED");
    for (const first of line.firstLaunches) lines.push(`  ${first.cwd}  ${first.detail}`, first.exited ? "    Check Activity for a completed replacement." : `    passe task retry ${first.task}`);
  }
  if (line.gone.length > 0) {
    lines.push("", `WAS OPEN — ${line.gone.length} to bring back`);
    for (const gone of line.gone) {
      const repo = gone.repo ? ` (${gone.repo})` : "";
      lines.push(
        `  ${gone.worktree}${repo}  ${gone.status}, last seen ${ago(line.scannedAt - gone.seenAt)} ago`,
      );
      for (const words of (gone.lastWords ?? "").split("\n").filter(Boolean)) {
        lines.push(`    > ${words}`);
      }
    }
  }
  return lines.join("\n");
}
