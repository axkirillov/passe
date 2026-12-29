import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";

import type { ActivityUpdate } from "./activity.ts";
import { keyOf, noteText, read, type Parked } from "./parked.ts";
import { hostDetail, isHost, type HostState } from "./session-host.ts";
import { current, recordDir, type SessionRecord } from "./session-record.ts";

export type FailedWake = { record: string; pane: string; key: string; worktree: string; detail: string };

export function wakeFingerprint(park: Parked): string | undefined {
  const note = noteText(park.key);
  if (park.mode !== "park" || park.parkedAt === undefined || park.notedAt === undefined || !note?.trim()) return;
  return createHash("sha256").update(JSON.stringify([
    park.cwd, park.agent, park.sessionId, park.recordId, park.askedAt, park.parkedAt, park.notedAt,
    park.log, park.task, park.transcript, park.wake, note, ...(park.message ? [park.message] : []),
  ])).digest("hex");
}

export function wakeAttempt(record: SessionRecord, records: readonly SessionRecord[]) {
  const { run } = record;
  const { wake, pane, worktree } = run;
  if (!wake || !pane || !isHost(pane) || record.origin !== "launched" || record.runs !== 1 || run.pid !== undefined) return;
  if (run.hostExit?.ready || run.hostExit?.pid !== undefined) return;
  if (record.state !== "starting" && !(record.state === "ended" && run.hostExit?.phase === "launch-error")) return;
  if (existsSync(join(recordDir(record.id), "report.json")) || (record.transcript && existsSync(record.transcript))) return;
  if (records.some(other => other.id !== record.id && other.run.worktree === worktree &&
      (current.includes(other.state) || other.run.startedAt >= run.startedAt))) return;
  if (wake.key !== keyOf(worktree)) return;
  const park = read(wake.key);
  if (!park || park.cwd !== worktree || !wake.fingerprint || wakeFingerprint(park) !== wake.fingerprint) return;
  const source = park.recordId && records.find(one => one.id === park.recordId);
  if (park.recordId && (!source || source.id !== record.previous || source.state !== "parked" ||
      source.run.worktree !== worktree || source.agent !== park.agent || source.harnessId !== park.sessionId)) return;
  return { park, pane, choice: wake.choice, address: source ? source.run.pane : undefined };
}

export function wakeNotice(record: SessionRecord, state: HostState, records: readonly SessionRecord[]): FailedWake | undefined {
  if (state.ready || state.pid !== undefined || !["outcome-unknown", "unknown-run", "launch-error"].includes(state.phase)) return;
  const attempt = wakeAttempt(record, records);
  if (!attempt) return;
  const { park, pane } = attempt;
  return { record: record.id, pane, key: park.key, worktree: park.worktree, detail: record.reason ?? hostDetail(state) };
}

export function refusedRetry(wake: FailedWake, why: string, tries: number, outdatedMachine?: string): ActivityUpdate {
  const remedy = outdatedMachine
    ? `The session host on ${outdatedMachine} is outdated and may not be able to settle this launch. Update host and retry installs this passe's host there first. Running sessions keep the old copy.\n`
    : "";
  return {
    id: `retry-wake:${wake.record}`, state: "attention", title: `Retry did not wake it${tries > 1 ? ` (${tries} tries)` : ""}`, target: wake.worktree,
    detail: remedy + why, action: "Retry", ...(outdatedMachine ? { secondaryAction: "Update host and retry" } : {}), exclusiveAction: true, error: `wake:${wake.key}`,
  };
}

export function wakeUpdates(wakes: readonly FailedWake[], reported: Set<string>): ActivityUpdate[] {
  const updates: ActivityUpdate[] = [];
  const pending = new Set(wakes.map(wake => wake.record));
  for (const wake of wakes) {
    if (reported.has(wake.record)) continue;
    reported.add(wake.record);
    updates.push({ id: `retry-wake:${wake.record}`, state: "attention", title: "It was not woken", target: wake.worktree,
      detail: `${wake.detail}\nRetry checks the original run and starts one session from the saved note only if the host confirms launch failure.`, action: "Retry", exclusiveAction: true, error: `wake:${wake.key}` });
  }
  for (const id of reported) {
    if (pending.has(id)) continue;
    reported.delete(id);
    updates.push({ id: `retry-wake:${id}`, state: "attention", title: "", gone: true });
  }
  return updates;
}
