import type { PastRequest, RequestAnswer } from "./plugin-api.ts";
import { validHarnessId } from "./harness-models.ts";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { resolve, dirname, join } from "node:path";
import { opened, stamped, taskOf } from "./about.ts";

import { insidePath, onMac, onMachine } from "./machine.ts";
import type { Session } from "./line.ts";
import { all as archivedRows, daysLeft } from "./archived.ts";
import { all as parkedRows, keyOf as parkKeyOf } from "./parked.ts";
import { waiting } from "./waiting.ts";
import { claimed, dir, idOf, read, roundFor, roundsByTree, treeOf } from "./log.ts";
import { artifactsDir, conversationsDir, requestOf, roundDir } from "./paths.ts";
import { answerOf, historyUnder } from "./request-history.ts";
import { workflowsInUse } from "./workflows-use.ts";
type Progress = NonNullable<import("./line.ts").Session["workflow"]>;
import type { TaskTokens } from "./token-count.ts";

export type Conversation = { agent: Session["agent"]; sessionId: string };
export type Membership = Conversation & {
  version: 1;
  taskId: string;
  startedAt: number;
  recordedAt: number;
  endedAt?: number;
  worktrees: string[];
  branches?: Record<string, string>;
  transcripts: string[];
  model?: string;
  effort?: string;
  previous?: Conversation;
};
export type HistorySession = Membership & {
  state: string;
  inferred?: true;
  archived?: string;
  schedule?: { key: string; label: string };
  binned?: true;
  address?: string;
  pr?: Session["pr"];
  openable?: true;
};
export type Artifact = { name: string; path: string; folder: boolean; size: number; writtenAt: number };
export type TaskHistory = {
  id: string;
  artifacts: Artifact[];
  original?: string;
  workflow?: Progress;
  sessions: HistorySession[];
  requests: (PastRequest & { answer: RequestAnswer })[];
  tokens?: TaskTokens;
  warnings: string[];
};

export function taskIdFor(session: Pick<Session, "cwd">, roundOf: (task: string) => string | undefined = roundFor): string | undefined {
  const cwd = taskOf(session.cwd);
  return claimed(cwd) ?? roundOf(cwd);
}

function fileFor(id: string, session: Conversation): string {
  if (idOf(dir(id)) !== id || !existsSync(dir(id))) throw new Error("the task log is missing or invalid.");
  if (!session.sessionId || !validHarnessId(session.agent)) throw new Error("the task conversation is invalid.");
  return join(conversationsDir(id), session.agent, `${encodeURIComponent(session.sessionId)}.json`);
}

function parse(file: string, id: string): Membership {
  const value = JSON.parse(readFileSync(file, "utf8")) as Membership;
  if (value.version !== 1 || value.taskId !== id || !validHarnessId(value.agent) ||
      typeof value.sessionId !== "string" || !value.sessionId ||
      !Number.isFinite(value.startedAt) || !Number.isFinite(value.recordedAt) ||
      (value.endedAt !== undefined && !Number.isFinite(value.endedAt)) ||
      (value.model !== undefined && typeof value.model !== "string") ||
      (value.effort !== undefined && typeof value.effort !== "string") ||
      (value.previous !== undefined && (!value.previous || !validHarnessId(value.previous.agent) ||
        typeof value.previous.sessionId !== "string" || !value.previous.sessionId)) ||
      (value.branches !== undefined && (!value.branches || typeof value.branches !== "object" || Array.isArray(value.branches) ||
        !Object.values(value.branches).every(branch => typeof branch === "string"))) ||
      !Array.isArray(value.worktrees) || !value.worktrees.every(path => typeof path === "string") ||
      !Array.isArray(value.transcripts) || !value.transcripts.every(path => typeof path === "string")) {
    throw new Error(`invalid task membership: ${file}`);
  }
  return value;
}

function checkedOutBranch(cwd: string) {
  try {
    const link = /^gitdir: (.+)$/m.exec(readFileSync(join(cwd, ".git"), "utf8"));
    if (!link) return;
    const machine = onMachine(cwd);
    const dir = resolve(insidePath(cwd), link[1]);
    const head = readFileSync(join(machine ? onMac(machine.machine, dir) : dir, "HEAD"), "utf8");
    return /^ref: refs\/heads\/(.+)$/m.exec(head)?.[1];
  } catch { return; }
}

export function rememberSession(id: string, session: Pick<Session, "agent" | "sessionId" | "cwd" | "startedAt" | "model" | "effort">,
  transcript?: string, previous?: Conversation, now = Date.now()): void {
  const file = fileFor(id, session);
  const prior = existsSync(file) ? parse(file, id) : undefined;
  const value: Membership = {
    ...prior, version: 1, taskId: id, agent: session.agent, sessionId: session.sessionId,
    startedAt: prior?.startedAt ?? session.startedAt ?? now, recordedAt: now,
    worktrees: [...new Set([...(prior?.worktrees ?? []), session.cwd])],
    transcripts: [...new Set([...(prior?.transcripts ?? []), ...(transcript ? [transcript] : [])])],
    model: session.model ?? prior?.model, effort: session.effort ?? prior?.effort,
    previous: prior?.previous ?? (previous && !same(session, previous) ? { agent: previous.agent, sessionId: previous.sessionId } : undefined),
  };
  const branch = checkedOutBranch(session.cwd);
  if (branch) value.branches = { ...prior?.branches, [session.cwd]: branch };
  delete value.endedAt;
  save(file, value);
}

export function endSession(id: string, session: Conversation, now = Date.now()): void {
  const file = fileFor(id, session);
  if (!existsSync(file)) return;
  const value = parse(file, id);
  value.endedAt = now;
  save(file, value);
}

function save(file: string, value: Membership): void {
  const folder = dirname(file);
  mkdirSync(folder, { recursive: true });
  const temporary = join(folder, `.${randomUUID()}.tmp`);
  writeFileSync(temporary, JSON.stringify(value, null, 2) + "\n");
  renameSync(temporary, file);
}

export function memberships(id: string): { sessions: Membership[]; warnings: string[] } {
  const sessions: Membership[] = [];
  const warnings: string[] = [];
  if (!existsSync(conversationsDir(id))) return { sessions, warnings };
  for (const agent of readdirSync(conversationsDir(id), { withFileTypes: true }).filter(e => e.isDirectory() && validHarnessId(e.name)).map(e => e.name)) {
    const folder = join(conversationsDir(id), agent);
    if (!existsSync(folder)) continue;
    for (const entry of readdirSync(folder).filter(name => name.endsWith(".json"))) {
      try { sessions.push(parse(join(folder, entry), id)); }
      catch (e) { warnings.push(e instanceof Error ? e.message : String(e)); }
    }
  }
  return { sessions, warnings };
}

export function taskHistory(id: string, live: Session[], rounds: PastRequest[] | typeof historyUnder = historyUnder, now = Date.now()): TaskHistory {
  fileFor(id, { agent: "validate", sessionId: "validate" });
  const stored = memberships(id);
  const sessions: HistorySession[] = stored.sessions.map(session => ({ ...session, state: "earlier session" }));
  const warnings = [...stored.warnings];
  const roundOf = roundsByTree();
  const taskAt = new Map<string, string | undefined>();
  const taskFor = (cwd: string) => {
    if (!taskAt.has(cwd)) taskAt.set(cwd, taskIdFor({ cwd }, roundOf));
    return taskAt.get(cwd);
  };
  const add = (session: Conversation & { cwd: string }, state: string, log?: string, transcript?: string) => {
    const saved = sessions.find(one => same(one, session));
    if (!saved && (log ? idOf(log) !== id : taskIdFor(session, roundOf) !== id)) return;
    const row = saved ?? {
      version: 1 as const, taskId: id, ...session, startedAt: 0, recordedAt: 0,
      worktrees: [session.cwd], transcripts: transcript ? [transcript] : [], state, inferred: true as const,
    };
    row.state = state;
    if (!saved) sessions.push(row);
    return row;
  };
  for (const archived of archivedRows()) {
    const state = archived.binned ? `in the bin · ${daysLeft(archived, now)} ${daysLeft(archived, now) === 1 ? "day" : "days"} left` : "archived";
    const row = add(archived, state, archived.log, archived.transcript);
    if (row) {
      row.archived = archived.key;
      if (archived.binned) row.binned = true;
    }
  }
  const occupied = new Set(live.map(session => parkKeyOf(session.cwd)));
  const wait = waiting();
  for (const parked of parkedRows()) {
    const group = wait && parked.mode === "park" && parked.parkedAt !== undefined ? wait.groupOf(parked) : undefined;
    const row = add(parked, group ?? (parked.parkedAt !== undefined ? "parked" : "parking"), parked.log, parked.transcript);
    if (row && wait && group && parked.wake && !occupied.has(parked.key) && (!parked.log || idOf(parked.log) === id)) {
      row.schedule = { key: parked.key, label: wait.historyLabel(parked) };
    }
  }
  for (const session of live) {
    const row = add(session, session.bucket ?? session.status);
    if (row) {
      delete row.schedule;
      row.address = session.address;
      row.pr = session.pr;
      row.model = session.model ?? row.model;
      row.effort = session.effort ?? row.effort;
    }
  }
  const liveTrees = new Set(live.map(session => physical(session.cwd)));
  for (const session of sessions) {
    const tree = session.worktrees.at(-1);
    if (!tree || liveTrees.has(physical(tree))) continue;
    if (session.binned || (session.state === "earlier session" && session.transcripts.some(path => existsSync(path)))) session.openable = true;
  }
  sessions.sort((a, b) => a.startedAt - b.startedAt || a.recordedAt - b.recordedAt);
  let workflow: Progress | undefined;
  try { workflow = workflowsInUse()?.workflows.history(roundDir(id)); }
  catch (e) { warnings.push(e instanceof Error ? e.message : String(e)); }
  const original = read(requestOf(id)) ?? read(join(dir(id), "prompted.md"));
  const taskTree = treeOf(id);
  const realPaths = new Map<string, string>();
  const real = (path: string) => realPaths.get(path) ?? realPaths.set(path, physical(path)).get(path)!;
  const trees = new Set([...sessions.flatMap(session => session.worktrees), ...(taskTree ? [taskTree] : [])].map(real));
  const candidates = Array.isArray(rounds) ? rounds : rounds(path => trees.has(real(path)));
  const relevant = candidates.filter(round => {
    if (!round.taskPath) return false;
    const path = real(round.taskPath);
    const intervals = sessions.filter(session => session.worktrees.some(tree => real(tree) === path));
    if (intervals.some(session => !session.inferred && round.openedAt >= session.startedAt &&
        (session.endedAt ? round.openedAt <= session.endedAt : taskFor(path) === id))) return true;
    return intervals.every(session => session.inferred) && !!taskTree && real(taskTree) === path &&
      taskFor(path) === id && (!stamped(id) || round.openedAt >= opened(id).getTime());
  });
  return { id, original, workflow, artifacts: artifacts(id), sessions, requests: relevant.map(round => ({ ...round, answer: answerOf(round.id) })), warnings };
}

export function artifacts(id: string): Artifact[] {
  const folder = artifactsDir(id);
  let names: string[];
  try { names = readdirSync(folder).filter(name => !name.startsWith(".")); } catch { return []; }
  return names.flatMap(name => {
    const path = join(folder, name);
    try {
      const stat = statSync(path);
      return [{ name, path, folder: stat.isDirectory(), size: stat.isDirectory() ? 0 : stat.size, writtenAt: stat.mtimeMs }];
    } catch { return []; }
  }).sort((a, b) => b.writtenAt - a.writtenAt);
}

export async function requestText(ids: string[], rounds: PastRequest[], pause: () => Promise<void>): Promise<Record<string, string>> {
  const wanted = new Set(ids);
  const taskAt = new Map<string, string | undefined>();
  const roundOf = roundsByTree();
  const text: Record<string, string[]> = {};
  let read = 0;
  for (const round of rounds) {
    if (++read % 50 === 0) await pause();
    if (!round.taskPath) continue;
    if (!taskAt.has(round.taskPath)) taskAt.set(round.taskPath, taskIdFor({ cwd: physical(round.taskPath) }, roundOf));
    const id = taskAt.get(round.taskPath);
    if (!id || !wanted.has(id)) continue;
    (text[id] ??= []).push(...[round.title, answerOf(round.id).said].filter((part): part is string => !!part));
  }
  return Object.fromEntries(Object.entries(text).map(([id, parts]) => [id, parts.join("\n")]));
}

function same(left: Conversation, right: Conversation): boolean {
  return left.agent === right.agent && left.sessionId === right.sessionId;
}

function physical(path: string): string {
  try { return realpathSync(path); } catch { return path; }
}
