import { byFile, harnessFor, savedHarness } from "./harness-plugins.ts";
import { existsSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { taskOf } from "./about.ts";
import { allWithoutNotes as archived } from "./archived.ts";
import { flagsCarried, openSession } from "./lifecycle.ts";
import type { Gone } from "./line.ts";
import { claimed, dir, roundFor } from "./log.ts";
import { onMachine } from "./machine.ts";
import { keyOf, read as stopRequest } from "./parked.ts";
import { roundDir } from "./paths.ts";
import { journalConversationAt } from "./journal.ts";
import { missingModel, whyNot, type Restored } from "./restore.ts";
import { pasteLater } from "./send.ts";
import { inspectHost } from "./session-host.ts";
import { current, guestRestarted, readRecord, readReport, recordDir, recordsAt, updateRecord } from "./session-record.ts";
import { lockFolder } from "./workflow-lock.ts";
import * as workflow from "./workflow-run.ts";

const continuation = "The guest restarted. Continue the original task in this conversation and phase. Check what actually happened before repeating any interrupted action. Keep pending decisions, waits and tool denials in force. If a decision was pending, present it again; the restart is not approval.";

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

export async function recoverGuest(gone: Gone, automatic: boolean, launch = openSession, inspect = inspectHost, send = pasteLater): Promise<Restored> {
  const id = gone.record;
  if (!id) return { ok: false, why: "No interrupted run was identified." };
  let release: (() => void) | undefined, releaseWorkflow: (() => void) | undefined;
  try {
    release = lockFolder(recordDir(id), "recovery.lock", "guest recovery");
    const old = readRecord(id);
    if (!old || old.state !== "lost" || old.reason !== guestRestarted || old.dismissed !== undefined || old.harnessId !== gone.sessionId || old.agent !== gone.agent || old.run.worktree !== gone.cwd) throw new Error("This is no longer the interrupted run.");
    if (automatic && old.restoreProblem) return { ok: false, why: old.restoreProblem };
    const { worktree: cwd, pane, machine, guestBoot } = old.run;
    if (!machine || !pane?.startsWith(`session-host/machine/${encodeURIComponent(machine)}/`) || onMachine(cwd)?.machine !== machine || !guestBoot) throw new Error("The original guest could not be identified.");
    const state = inspect(pane);
    if (!["unknown-run", "outcome-unknown"].includes(state.phase) || state.guestBoot?.machineId !== guestBoot.machineId || state.guestBoot.bootId === guestBoot.bootId) throw new Error("The guest restart is not confirmed.");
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
    let run = round ? workflow.read(round) : undefined;
    if (round && run) {
      releaseWorkflow = await lockPhase(run);
      run = workflow.read(round);
      const from = { cwd, agent: old.agent, sessionId: gone.sessionId, address: pane };
      if (!run || !workflow.matches(from, run.owner) || run.pending || run.retiring || !(run.status === "running" || (run.status === "blocked" && run.orphaned)) || workflow.completed(run)) throw new Error("Workflow ownership or a phase transition needs review; no session was launched.");
    }
    const entry = { cause: "guest recovery", by: "window" as const };
    const claim = updateRecord(id, { restoreProblem: "Recovery was started. Check the successor before retrying." }, entry);
    if (!claim.ok) throw new Error(claim.why);
    const opened = await launch({ guestRecoveryOf: id, cwd, agent, resume, resumeId: gone.sessionId, log: taskId ? dir(taskId) : undefined, flags: flagsCarried({ ...gone, agent }, agent) });
    if (!opened.ok) throw new Error(opened.why);
    const next = opened.session;
    const record = next.recordId && readRecord(next.recordId);
    if (opened.reused || !record || record.previous !== id || record.state !== "live" || record.harnessId !== gone.sessionId || record.run.pane !== next.address || next.sessionId !== gone.sessionId || record.agent !== agent || next.agent !== agent || next.cwd !== cwd || next.machine !== machine || next.host?.phase !== "ready" || next.host.guestBoot?.machineId !== guestBoot.machineId || next.host.guestBoot.bootId !== state.guestBoot.bootId || !next.address || next.address === pane) throw new Error("The ready successor could not be confirmed. No continuation was sent.");
    const report = readReport(record.id);
    if (report?.ended || report?.harnessId !== gone.sessionId || (byFile(agent) && report.transcript !== resume)) throw new Error("The successor did not confirm the original conversation. No continuation was sent.");
    if (run) workflow.adopt(run, next);
    releaseWorkflow?.();
    releaseWorkflow = undefined;
    const sent = await send(next.address, continuation);
    if (!sent.ok) throw new Error(`Conversation restored. Continuation delivery was not confirmed: ${sent.why}`);
    const done = updateRecord(id, { dismissed: Date.now(), restoreProblem: undefined }, entry);
    return done.ok ? { ok: true } : done;
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    if (release && readRecord(id)?.dismissed === undefined) updateRecord(id, { restoreProblem: why }, { cause: "guest recovery needs attention", by: "window" });
    return { ok: false, why };
  } finally { releaseWorkflow?.(); release?.(); }
}
