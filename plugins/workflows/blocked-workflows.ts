import { host } from "./host.ts";
import type { ActivityUpdate, FirstLaunch } from "passe/plugin-api";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { waitingForFirstLaunch } from "./workflow-launch.ts";
import { progress, retryPhaseBeforeLaunch, type Run } from "./workflow-run.ts";

export const missingSessionGrace = 60_000;
const dismissedFile = (round: string) => join(round, "workflow-dismissed");

export type Block = { round: string; detail: string; target?: string; retry: boolean; resume?: string };

export function dismissBlocked(block: Block): void {
  const details = dismissedBlocks(block.round);
  details.add(block.detail);
  host.atomic(dismissedFile(block.round), JSON.stringify([...details]));
}

function dismissedBlocks(round: string): Set<string> {
  let text: string;
  try { text = readFileSync(dismissedFile(round), "utf8"); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return new Set();
    throw error;
  }
  if (text.startsWith("[")) {
    try {
      const details = JSON.parse(text);
      if (Array.isArray(details) && details.every(detail => typeof detail === "string")) return new Set(details);
    } catch {}
  }
  return new Set([text]);
}

function dismissedBlock(round: string, detail: string): boolean {
  try { return dismissedBlocks(round).has(detail); } catch { return false; }
}

export function workflowActivityUpdates(
  runs: readonly Run[], launches: readonly FirstLaunch[], blocked: Map<string, Block>, first: Map<string, FirstLaunch>, shown: (path: string) => string,
  replacements: Record<string, string> = {}, resumable: Record<string, string> = {}, heldAddresses: ReadonlySet<string> = new Set(),
): ActivityUpdate[] {
  const byRound = new Map(runs.map(run => [run.round, run]));
  const byAddress = new Map(launches.map(launch => [launch.pane, launch]));
  const combined = new Set(runs.filter(run => run.orphaned !== undefined && !run.pending && !!run.owner?.address && heldAddresses.has(run.owner.address)));
  for (const [pane, launch] of byAddress) {
    const run = byRound.get(launch.round);
    const owners = runs.filter(other => other.pending?.target === pane);
    if (!run && !owners.length) continue;
    if (!run || owners.length !== 1 || !waitingForFirstLaunch(run, launch)) {
      byAddress.delete(pane);
      continue;
    }
    combined.add(run);
    const { name, phase, why } = progress(run);
    const replacement = launch.exited ? replacements[run.id] : undefined;
    const detail = [
      `${name} · ${phase}: ${why || launch.detail}`,
      why && why !== launch.detail && launch.detail,
      replacement && `Completed replacement: ${replacement}`,
    ].filter(Boolean).join("\n");
    byAddress.set(pane, { ...launch, grouped: true, replacement, detail });
  }
  for (const pane of byAddress.keys()) blocked.delete(`successor:${pane}`);
  const workflows = blockedWorkflowUpdates(runs, blocked, shown, dismissedBlock, Date.now(), combined, resumable);
  const attempts = host.firstLaunchUpdates([...byAddress.values()], first);
  return [...workflows, ...attempts.filter(update => !blocked.has(update.id))];
}

export function blockedWorkflowUpdates(
  runs: readonly Run[], reported: Map<string, Block>, shown: (path: string) => string,
  dismissed: (round: string, detail: string) => boolean = dismissedBlock, now = Date.now(), combined = new Set<Run>(),
  resumable: Record<string, string> = {},
): ActivityUpdate[] {
  const updates: ActivityUpdate[] = [];
  const groups = new Map<string, Run[]>();
  for (const run of runs) {
    if (run.status !== "blocked" || combined.has(run)) continue;
    const target = run.pending?.target;
    const id = host.isHost(target) ? `successor:${target}` : `workflow:${run.round}`;
    const group = groups.get(id) ?? [];
    group.push(run);
    groups.set(id, group);
  }
  for (const [id, group] of groups) {
    const [run] = group;
    const pending = run.pending;
    const target = pending?.target;
    const detail = group.map(item => {
      const { name, phase, why } = progress(item);
      return `${name} · ${phase}: ${why ?? "workflow blocked"}`;
    }).join("\n");
    const retry = group.length === 1 && retryable(run) && (!host.isHost(target) || !!pending?.source.address);
    const resume = !retry && group.length === 1 ? resumable[run.id] : undefined;
    const previous = reported.get(id);
    if (!previous && stillReturning(run, now)) continue;
    if (previous?.round === run.round && previous.detail === detail && previous.target === target && previous.retry === retry && previous.resume === resume) continue;
    if (dismissed(run.round, detail)) {
      if (previous) {
        reported.delete(id);
        if (!dismissed(previous.round, previous.detail)) updates.push({ id, state: "attention", title: "", gone: true });
      }
      continue;
    }
    reported.set(id, { round: run.round, detail, target, retry, ...(resume ? { resume } : {}) });
    const guidance = retry && pending?.source.address && target && host.canSealHostLaunch(target)
      ? "\nRetry can cancel the launch before its worker starts and restore the source session without duplicating work."
      : resume ? `\nThe session's run exited. Resume checks that ${machineOf(run)} answers, that the transcript and worktree are unchanged and that no other run is live, then reopens the same conversation in this phase.` : "";
    const error = host.isHost(target) ? id : `workflow-blocked:${run.round}`;
    const action = retry ? { action: "Retry", actionRecord: target, exclusiveAction: host.isHost(target) } : resume ? { action: "Resume", actionRecord: resume, exclusiveAction: true } : {};
    updates.push({ id, state: "attention", title: "Workflow blocked", target: shown(run.round), detail: detail + guidance, error, ...action });
  }
  for (const [id, block] of reported) {
    if (groups.has(id)) continue;
    reported.delete(id);
    if (runs.some(run => run.round === block.round && run.status === "blocked")) {
      updates.push({ id, state: "attention", title: "", gone: true });
    } else {
      updates.push({ id, state: "success", title: "Workflow unblocked", detail: block.detail });
    }
  }
  return updates;
}

function machineOf(run: Run): string {
  const address = run.owner?.address ?? "";
  const named = /^session-host\/machine\/([^/]+)\//.exec(address);
  return named ? decodeURIComponent(named[1]) : "the machine";
}

function retryable(run: Run): boolean {
  return run.pending ? !run.pending.ready : retryPhaseBeforeLaunch(run) !== undefined;
}

function stillReturning(run: Run, now: number): boolean {
  return typeof run.orphaned === "number" && now - run.orphaned < missingSessionGrace;
}
