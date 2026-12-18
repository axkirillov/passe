import { byFile, harnessFor, savedHarness } from "./harness-plugins.ts";
import { existsSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { taskOf } from "./about.ts";
import { allWithoutNotes as archived } from "./archived.ts";
import { flagsCarried, openSession } from "./lifecycle.ts";
import { recordRow, type Gone } from "./line.ts";
import { claimed, dir, roundFor } from "./log.ts";
import { onMachine } from "./machine.ts";
import { keyOf, read as stopRequest } from "./parked.ts";
import { roundDir } from "./paths.ts";
import { journalConversationAt } from "./journal.ts";
import { missingModel, whyNot, type Restored } from "./restore.ts";
import { pasteLater } from "./send.ts";
import { inspectHost, type HostState } from "./session-host.ts";
import { allRecords, current, guestRestarted, readRecord, readReport, recordDir, recordsAt, updateRecord, type SessionRecord } from "./session-record.ts";
import { lockFolder } from "./workflow-lock.ts";
import * as workflow from "./workflow-run.ts";
import { exitConfirmed, exitedOwner } from "./exited-owner.ts";

const guestContinuation = "The guest restarted. Continue the original task in this conversation and phase. Check what actually happened before repeating any interrupted action. Keep pending decisions, waits and tool denials in force. If a decision was pending, present it again; the restart is not approval.";
const exitContinuation = "The session exited while its workflow phase was running, and the user pressed Resume. Continue the original task in this conversation and phase. Check what actually happened before repeating any interrupted action. Keep pending decisions, waits and tool denials in force. If a decision was pending, present it again; resuming is not approval.";

type Proof = {
  cause: string;
  continuation: string;
  automatic: boolean;
  round?: string;
  interrupted(old: SessionRecord): boolean;
  confirmed(state: HostState, boot: NonNullable<SessionRecord["run"]["guestBoot"]>, machine: string): void;
  owns(run: workflow.Run): boolean;
};

const guestProof = (automatic: boolean): Proof => ({
  cause: "guest recovery",
  continuation: guestContinuation,
  automatic,
  interrupted: old => old.state === "lost" && old.reason === guestRestarted && old.dismissed === undefined,
  confirmed(state, boot) {
    if (!["unknown-run", "outcome-unknown"].includes(state.phase) || state.guestBoot?.machineId !== boot.machineId || state.guestBoot.bootId === boot.bootId) throw new Error("The guest restart is not confirmed.");
  },
  owns: run => run.status === "running" || (run.status === "blocked" && !!run.orphaned),
});

const exitProof = (round: string): Proof => ({
  cause: "workflow resume",
  continuation: exitContinuation,
  automatic: false,
  round,
  interrupted: old => exitConfirmed(old) && !readReport(old.id)?.ended,
  confirmed(state, boot, machine) {
    if (state.phase === "outcome-unknown") throw new Error(`${machine} does not answer yet${state.reason ? ` (${state.reason})` : ""}. Nothing was launched; press Resume again once it answers.`);
    if (state.guestBoot?.machineId !== boot.machineId) throw new Error(`${machine} did not identify its guest. Nothing was launched.`);
    if (state.guestBoot.bootId !== boot.bootId) throw new Error(`${machine} restarted since the run exited. Guest recovery handles that case; nothing was launched.`);
    if (state.phase !== "ended" && state.phase !== "unknown-run") throw new Error(`The original run is ${state.phase}, not ended. Nothing was launched.`);
  },
  owns: run => run.status === "blocked" && !!run.orphaned,
});

async function lockPhase(run: workflow.Run) {
  const until = Date.now() + 3000;
  for (;;) {
    try { return workflow.lock(run); }
    catch (error) {
      if (Date.now() >= until || !(error instanceof Error && error.message === "a workflow transition is already running.")) throw error;
      await delay(50);
    }
  }
}

export function recoverGuest(gone: Gone, automatic: boolean, launch = openSession, inspect = inspectHost, send = pasteLater): Promise<Restored> {
  return recoverRun(gone, guestProof(automatic), launch, inspect, send);
}

export async function resumeExited(round: string, recordId: string, launch = openSession, inspect = inspectHost, send = pasteLater, records = allRecords): Promise<Restored> {
  let run: workflow.Run | undefined;
  try { run = workflow.read(round); }
  catch (error) { return { ok: false, why: error instanceof Error ? error.message : String(error) }; }
  const owner = run && exitedOwner(run, records());
  if (!run || !owner || owner.id !== recordId) return { ok: false, why: "This workflow no longer waits on that exited run. Nothing was launched." };
  return recoverRun(recordRow(owner), exitProof(round), launch, inspect, send);
}

async function recoverRun(gone: Gone, proof: Proof, launch: typeof openSession, inspect: typeof inspectHost, send: typeof pasteLater): Promise<Restored> {
  const id = gone.record;
  if (!id) return { ok: false, why: "No interrupted run was identified." };
  let release: (() => void) | undefined, releaseWorkflow: (() => void) | undefined;
  try {
    release = lockFolder(recordDir(id), "recovery.lock", proof.cause);
    const old = readRecord(id);
    if (!old || !proof.interrupted(old) || old.harnessId !== gone.sessionId || old.agent !== gone.agent || old.run.worktree !== gone.cwd) throw new Error("This is no longer the interrupted run.");
    if (proof.automatic && old.restoreProblem) return { ok: false, why: old.restoreProblem };
    const { worktree: cwd, pane, machine, guestBoot } = old.run;
    if (!machine || !pane?.startsWith(`session-host/machine/${encodeURIComponent(machine)}/`) || onMachine(cwd)?.machine !== machine || !guestBoot) throw new Error("The original guest could not be identified.");
    const state = inspect(pane);
    proof.confirmed(state, guestBoot, machine);
    if (stopRequest(keyOf(cwd)) || archived().some(one => one.sessionId === old.harnessId && one.cwd === cwd)) throw new Error("This session has a stop, wait or archive record.");
    if (recordsAt(cwd).some(one => one.id !== id && (current.includes(one.state) || one.run.startedAt >= old.run.startedAt))) throw new Error("Another run occupies or already followed this worktree.");
    const blocked = whyNot(cwd);
    if (blocked) throw new Error(blocked);
    const agent = savedHarness(old.agent, byFile(old.agent) ? old.transcript : undefined);
    harnessFor(agent);
    const model = missingModel({ ...gone, agent });
    if (model) throw new Error(`${model} is no longer in the model list.`);
    const resume = byFile(agent) ? old.transcript : old.harnessId;
    if (!resume || (byFile(agent) && journalConversationAt(resume) !== old.harnessId) || (old.transcript && !existsSync(old.transcript))) throw new Error("The recorded transcript could not be confirmed.");
    const worktree = taskOf(cwd);
    const task = claimed(worktree) ?? roundFor(worktree);
    if (old.task && task && old.task !== task) throw new Error("The worktree now belongs to another task.");
    const taskId = old.task ?? task;
    const round = taskId && roundDir(taskId);
    if (proof.round && round !== proof.round) throw new Error("The run no longer belongs to this workflow.");
    let run = round ? workflow.read(round) : undefined;
    if (proof.round && !run) throw new Error("The workflow could not be read.");
    if (round && run) {
      releaseWorkflow = await lockPhase(run);
      run = workflow.read(round);
      const from = { cwd, agent: old.agent, sessionId: gone.sessionId, address: pane };
      if (!run || !workflow.matches(from, run.owner) || run.pending || run.retiring || !proof.owns(run) || workflow.completed(run)) throw new Error("Workflow ownership or a phase transition needs review; no session was launched.");
    }
    const entry = { cause: proof.cause, by: "window" as const };
    const claim = updateRecord(id, { restoreProblem: "Recovery was started. Check the successor before retrying." }, entry);
    if (!claim.ok) throw new Error(claim.why);
    const opened = await launch({ recoveryOf: id, cwd, agent, resume, resumeId: gone.sessionId, log: taskId ? dir(taskId) : undefined, flags: flagsCarried({ ...gone, agent }, agent) });
    if (!opened.ok) throw new Error(opened.why);
    const next = opened.session;
    const record = next.recordId && readRecord(next.recordId);
    if (opened.reused || !record || record.previous !== id || record.state !== "live" || record.harnessId !== gone.sessionId || record.run.pane !== next.address || next.sessionId !== gone.sessionId || record.agent !== agent || next.agent !== agent || next.cwd !== cwd || next.machine !== machine || next.host?.phase !== "ready" || next.host.guestBoot?.machineId !== guestBoot.machineId || next.host.guestBoot.bootId !== state.guestBoot!.bootId || !next.address || next.address === pane) throw new Error("The ready successor could not be confirmed. No continuation was sent.");
    const report = readReport(record.id);
    if (report?.ended || report?.harnessId !== gone.sessionId || (byFile(agent) && report.transcript !== resume)) throw new Error("The successor did not confirm the original conversation. No continuation was sent.");
    if (run) workflow.adopt(run, next);
    releaseWorkflow?.();
    releaseWorkflow = undefined;
    const sent = await send(next.address, proof.continuation);
    if (!sent.ok) throw new Error(`Conversation restored. Continuation delivery was not confirmed: ${sent.why}`);
    const done = updateRecord(id, { dismissed: Date.now(), restoreProblem: undefined }, entry);
    return done.ok ? { ok: true } : done;
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    if (release && readRecord(id)?.dismissed === undefined) updateRecord(id, { restoreProblem: why }, { cause: `${proof.cause} needs attention`, by: "window" });
    return { ok: false, why };
  } finally { releaseWorkflow?.(); release?.(); }
}
