import { existsSync } from "node:fs";
import { join } from "node:path";

import { stamped, tilde } from "./about.ts";
import type { ActivityUpdate } from "./activity.ts";
import { expoIdentity, readExpo } from "./expo.ts";
import { claimed } from "./log.ts";
import { onMachine } from "./machine.ts";
import { keyOf, read as stopRequest } from "./parked.ts";
import { requestOf, roundDir } from "./paths.ts";
import { confirmLaunchFailure, hostDetail, isHost, type HostState } from "./session-host.ts";
import { allRecords, current, readRecord, recordDir, type SessionRecord } from "./session-record.ts";
import { matches, type Identity, type Run } from "./workflow-run.ts";
import type { Runtime } from "./lifecycle.ts";

type Attempt = { task: string; round: string; cwd: string; pane: string; expo: Identity };
export type FirstLaunch = Attempt & { record: string; detail: string; exited?: true; grouped?: true; replacement?: string };

export function taskRound(task: string): string {
  if (!stamped(task) || /[/\\\0]/.test(task)) throw new Error("Expected a task ID.");
  return roundDir(task);
}

export function exitedBeforeReady(state?: HostState): boolean {
  return state?.phase === "ended" && state.ready === false;
}

function firstAttempt(record: SessionRecord): Attempt | undefined {
  const { task, previous, run } = record;
  if (!task || !previous || record.origin !== "launched" || record.runs !== 1 || run.pid !== undefined || !run.pane || !isHost(run.pane)) return;
  const exited = exitedBeforeReady(run.hostExit);
  if (!exited && (run.hostExit?.ready || run.hostExit?.pid !== undefined)) return;
  if (record.state !== "starting" && !(record.state === "ended" && (exited || run.hostExit?.phase === "launch-error"))) return;
  const round = roundDir(task);
  if (existsSync(join(recordDir(record.id), "report.json")) || (record.transcript && existsSync(record.transcript))) return;
  const expo = readExpo(round);
  const source = readRecord(previous);
  if (!expo || !source || source.harnessId !== expo.sessionId || source.run.worktree !== expo.cwd || source.agent !== expo.agent) return;
  return { task, round, expo: expoIdentity(expo), pane: run.pane, cwd: run.worktree };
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

export function waitingForFirstLaunch(run: Run, attempt: Omit<Attempt, "task">): boolean {
  const p = run.pending;
  return run.round === attempt.round && run.status === "blocked" && run.index === 0 && !run.completed.length && !!p && p.index === 0 &&
    !p.ready && p.target === attempt.pane && p.cwd === attempt.cwd && matches(attempt.expo, p.source) && matches(attempt.expo, run.owner);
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
  const newest = records.filter(record => record.task === task).sort((a, b) => b.run.startedAt - a.run.startedAt)[0];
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
  if (io.validate(cwd) !== cwd || onMachine(cwd)?.machine !== latest.run.machine || claimed(cwd) !== task || !existsSync(requestOf(task))) {
    throw new Error("The original task and worktree could not be confirmed.");
  }
  const occupied = records.some(other => other.id !== latest.id && other.run.worktree === cwd &&
    (current.includes(other.state) || other.run.startedAt >= latest.run.startedAt));
  if (occupied || stopRequest(keyOf(cwd)) || io.sessions().some(s => s.cwd === cwd)) {
    throw new Error("Another session or stop request occupies this worktree.");
  }
  return { cwd, expo, latest, pane };
}

export function sealFirstLaunch(task: string, expected: string | undefined, waiting: ((attempt: Attempt) => boolean) | undefined, io: Runtime) {
  const { cwd, expo, latest, pane } = checkFirstLaunch(task, expected, waiting, io);
  if (exitedBeforeReady(latest.run.hostExit)) throw new Error("The agent exited before readiness. Check Activity for a completed replacement.");
  const state = confirmLaunchFailure(pane);
  return { cwd, expo, latest, state };
}
