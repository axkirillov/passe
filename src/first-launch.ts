import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { atomic } from "./atomic.ts";
import { stamped, tilde } from "./about.ts";
import type { ActivityUpdate } from "./activity.ts";
import { expoIdentity, readExpo } from "./expo.ts";
import { claimed } from "./log.ts";
import { onMachine } from "./machine.ts";
import { keyOf, read as stopRequest } from "./parked.ts";
import { requestOf, roundDir, roundIdOf } from "./paths.ts";
import { confirmLaunchFailure, hostDetail, hostLive, isHost, type HostState } from "./session-host.ts";
import { allRecords, current, readRecord, recordDir, type SessionRecord } from "./session-record.ts";
import type { Identity } from "./session-identity.ts";
import type { Session } from "./line.ts";
import { checkedOutBranch } from "./destination.ts";
import type { Runtime } from "./lifecycle.ts";

type Attempt = { task: string; round: string; cwd: string; pane: string; expo?: Identity; branch?: string };
export type FirstLaunch = Attempt & { record: string; detail: string; exited?: true; grouped?: true; replacement?: string };

export function taskRound(task: string): string {
  if (!stamped(task) || /[/\\\0]/.test(task)) throw new Error("Expected a task ID.");
  return roundDir(task);
}

export function exitedBeforeReady(state?: HostState): boolean {
  return state?.phase === "ended" && state.ready === false;
}

const firstTargetFile = (round: string) => join(round, "first-target.json");

export function saveFirstTarget(round: string, cwd: string, pane: string, record?: string) {
  const branch = checkedOutBranch(cwd);
  atomic(firstTargetFile(round), JSON.stringify({ task: roundIdOf(round), cwd, pane, record, branch, prior: claimed(cwd) }), true);
}

function firstTarget(record: SessionRecord): Attempt | undefined {
  const { task, previous, run } = record;
  if (!task || record.origin !== "launched" || record.runs !== 1 || !run.pane || !isHost(run.pane)) return;
  const round = roundDir(task);
  let branch: string | undefined;
  if (existsSync(firstTargetFile(round))) {
    let target;
    try { target = JSON.parse(readFileSync(firstTargetFile(round), "utf8")); }
    catch { return; }
    if (!target || typeof target !== "object") return;
    if (target.task !== task || target.record !== record.id || target.cwd !== run.worktree || target.pane !== run.pane) return;
    if (typeof target.branch === "string") branch = target.branch;
    const owner = claimed(run.worktree);
    if (owner !== task && owner !== target.prior) return;
    if (!previous && !readExpo(round)) return { task, round, pane: run.pane, cwd: run.worktree };
  } else if (claimed(run.worktree) !== task) return;
  if (!previous) return;
  const expo = readExpo(round);
  const source = readRecord(previous);
  if (!expo || !source || source.harnessId !== expo.sessionId || source.run.worktree !== expo.cwd || source.agent !== expo.agent) return;
  return { task, round, ...(branch && { branch }), expo: expoIdentity(expo), pane: run.pane, cwd: run.worktree };
}

function newestLaunch(task: string, records: readonly SessionRecord[]): SessionRecord | undefined {
  return records.filter(record => record.task === task).sort((a, b) => b.run.startedAt - a.run.startedAt)[0];
}

function unrouted(round: string): boolean {
  return (existsSync(join(round, "expo.json")) || existsSync(firstTargetFile(round))) && !existsSync(join(round, "worktree")) && !existsSync(join(round, "ended.md"));
}

export function launchStillRunning(round: string, records: readonly SessionRecord[], facts: Readonly<Record<string, HostState>>): { record: string; detail: string } | undefined {
  const newest = unrouted(round) ? newestLaunch(roundIdOf(round), records) : undefined;
  const state = newest && facts[newest.id];
  if (!newest || !state || !hostLive(state) || !firstTarget(newest)) return;
  return { record: newest.id, detail: `${newest.run.pane}: ${hostDetail(state)}` };
}

export type LateLaunch = { round: string; task: string; record: string };

export function lateLaunches(sessions: readonly Session[], held: ReadonlySet<string>): LateLaunch[] {
  return sessions.flatMap(session => {
    const { taskId: task, recordId: record } = session;
    if (!task || !record || session.host?.phase !== "ready" || session.sessionId.startsWith("record:")) return [];
    const round = roundDir(task);
    if (!unrouted(round) || !(held.has(round) || existsSync(join(round, "handoff-failed")) || existsSync(join(round, "failed.md")))) return [];
    return [{ round, task, record }];
  });
}

export function checkLateLaunch(task: string, expected: string): Attempt & { pid?: number } {
  const round = taskRound(task);
  const newest = newestLaunch(task, allRecords());
  const attempt = newest && firstTarget(newest);
  if (!attempt || newest.id !== expected || !current.includes(newest.state) || !unrouted(round)) {
    throw new Error("No matching unrouted first launch.");
  }
  return { ...attempt, pid: newest.run.pid };
}

function firstAttempt(record: SessionRecord): Attempt | undefined {
  const { run } = record;
  const attempt = firstTarget(record);
  if (!attempt || run.pid !== undefined) return;
  const exited = exitedBeforeReady(run.hostExit);
  if (!exited && (run.hostExit?.ready || run.hostExit?.pid !== undefined)) return;
  if (record.state !== "starting" && !(record.state === "ended" && (exited || run.hostExit?.phase === "launch-error"))) return;
  if (existsSync(join(recordDir(record.id), "report.json")) || (record.transcript && existsSync(record.transcript))) return;
  return attempt;
}

export function firstLaunchNotice(record: SessionRecord, state: HostState, records: readonly SessionRecord[]): FirstLaunch | "skip" | undefined {
  const exited = exitedBeforeReady(state);
  if (!exited && (state.ready || !["outcome-unknown", "unknown-run", "launch-error"].includes(state.phase))) return;
  const attempt = firstAttempt(record);
  if (!attempt) return;
  const { task, round } = attempt;
  if (existsSync(join(round, "ended.md"))) return "skip";
  if (existsSync(join(round, "worktree"))) return state.phase === "launch-error" ? "skip" : undefined;
  if (!existsSync(join(round, "failed.md"))) return "skip";
  if (records.some(other => other.task === task && other.run.startedAt > record.run.startedAt)) return "skip";
  return { ...attempt, record: record.id, detail: hostDetail(state), ...(exited ? { exited: true } : {}) };
}

export function firstLaunchActivity(first: FirstLaunch, detail = first.detail): ActivityUpdate {
  const id = `successor:${first.pane}`;
  return {
    id, state: "attention", title: first.exited ? "First session exited before readiness" : "First launch not confirmed",
    target: tilde(first.cwd), detail, actionRecord: first.record, error: id,
    action: first.exited ? first.replacement ? "Retire" : undefined : "Retry",
    exclusiveAction: first.grouped,
    secondaryAction: first.exited ? undefined : "End without retry",
  };
}

export function firstLaunchUpdates(launches: readonly FirstLaunch[], reported: Map<string, FirstLaunch>): ActivityUpdate[] {
  const updates: ActivityUpdate[] = [];
  const pending = new Set<string>();
  for (const first of launches) {
    const { pane } = first;
    pending.add(pane);
    const prior = reported.get(pane);
    if (prior?.record === first.record && prior.detail === first.detail && prior.grouped === first.grouped && prior.replacement === first.replacement && prior.exited === first.exited) continue;
    reported.set(pane, first);
    updates.push(firstLaunchActivity(first));
  }
  for (const pane of reported.keys()) {
    if (pending.has(pane)) continue;
    reported.delete(pane);
    updates.push({ id: `successor:${pane}`, state: "attention", title: "", gone: true });
  }
  return updates;
}

export function checkFirstLaunch(task: string, expected: string | undefined, waiting: ((attempt: Attempt) => boolean) | undefined, io: Runtime) {
  const round = roundDir(task);
  const records = allRecords();
  const newest = newestLaunch(task, records);
  const latest = newest && readRecord(newest.id);
  const attempt = latest && firstAttempt(latest);
  if (!latest || !attempt || attempt.task !== task || !existsSync(join(round, "failed.md")) || existsSync(join(round, "worktree")) ||
      existsSync(join(round, "ended.md")) || (expected !== undefined && latest.id !== expected)) {
    throw new Error("No matching interrupted first launch.");
  }
  const { cwd, pane, expo } = attempt;
  if (waiting && !waiting(attempt)) {
    throw new Error("The workflow is not waiting for this first launch.");
  }
  if (io.validate(cwd) !== cwd || onMachine(cwd)?.machine !== latest.run.machine || !existsSync(requestOf(task))) {
    throw new Error("The original task and worktree could not be confirmed.");
  }
  const occupied = records.some(other => other.id !== latest.id && other.run.worktree === cwd &&
    (current.includes(other.state) || other.run.startedAt >= latest.run.startedAt));
  if (occupied || stopRequest(keyOf(cwd)) || io.sessions().some(s => s.cwd === cwd)) {
    throw new Error("Another session or stop request occupies this worktree.");
  }
  return { cwd, expo, latest, pane, branch: attempt.branch };
}

export function sealFirstLaunch(task: string, expected: string | undefined, waiting: ((attempt: Attempt) => boolean) | undefined, io: Runtime) {
  const { cwd, expo, latest, pane } = checkFirstLaunch(task, expected, waiting, io);
  if (exitedBeforeReady(latest.run.hostExit)) throw new Error("The agent exited before readiness. Check Activity for a completed replacement.");
  const state = confirmLaunchFailure(pane);
  return { cwd, expo, latest, state };
}
