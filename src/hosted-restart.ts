import { setTimeout as delay } from "node:timers/promises";
import { taskOf } from "./about.ts";
import { conversationFile } from "./conversation.ts";
import { byFile } from "./harness-plugins.ts";
import { flagsCarried, look, openSession, runtime, type Runtime } from "./lifecycle.ts";
import { recordRow, type Session } from "./line.ts";
import { dir, taskAt } from "./log.ts";
import { roundDir } from "./paths.ts";
import { abandonStep, finishStep, restartRecord } from "./record-steps.ts";
import { restartWords, type Restart } from "./rowmenu.ts";
import { inspectHostAsync, stopHostAsync } from "./session-host.ts";
import { readRecord } from "./session-record.ts";
import { workflowsInUse } from "./workflows-use.ts";

export type HostedRestart = { session: Session; want: Restart; message?: string };
export type Restarted = { ok: true; session: Session } | { ok: false; why: string };

const stopWithin = 20_000;

export async function restartHosted({ session: source, want, message }: HostedRestart, io: Runtime = runtime): Promise<Restarted> {
  let releaseWorkflow: (() => void) | undefined;
  let stopped = false;
  try {
    const live = (await look(io)).sessions;
    const session = live.find(one => one.address === source.address && one.sessionId === source.sessionId);
    if (!session?.address || !session.recordId) throw new Error("the session is no longer running.");
    if (session.request) throw new Error("the session has an open request again.");
    const cwd = io.validate(session.cwd);
    if (live.some(one => one.address !== session.address && taskOf(one.cwd) === cwd)) throw new Error("another session is running in this worktree.");
    const resume = byFile(session.agent) ? conversationFile(session.agent, session.sessionId, session.cwd) : session.sessionId;
    if (!resume) throw new Error("the session has no transcript to resume.");
    const task = session.taskId ?? taskAt(session.cwd);
    const inWorkflow = source.workflow && source.workflow.status !== "completed";
    const recovery = task && inWorkflow ? await workflowsInUse()?.workflows.recover(roundDir(task), session, false) : undefined;
    releaseWorkflow = recovery?.release;

    const flags = restartFlags(session, want);
    if (!restartRecord(session, want)) throw new Error("the restart could not be recorded.");
    await stop(session.address);
    stopped = true;
    finishStep(session, "ended", `restarting ${restartWords(want)} in a new run`, { leaving: null });
    const opened = await openSession({
      recoveryOf: session.recordId, cwd, agent: session.agent, resume, resumeId: session.sessionId, message,
      flags, ...(task ? { log: dir(task) } : {}),
    }, io);
    if (!opened.ok) throw new Error(opened.why);
    recovery?.ready(opened.session);
    return { ok: true, session: opened.session };
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    if (!stopped) abandonStep(source, `would not restart ${restartWords(want)}: ${why}`, {}, ["restart"]);
    return { ok: false, why: stopped ? `the session was stopped, but its conversation did not reopen: ${why}` : why };
  } finally { releaseWorkflow?.(); }
}

function restartFlags(session: Session, want: Restart): string[] {
  const asked = want.flag.split(/\s+/).filter(Boolean);
  if (asked.some(flag => flag === "--model" || flag.startsWith("--model="))) return asked;
  const record = session.model ? undefined : readRecord(session.recordId!);
  const { model, provider } = record ? recordRow(record) : session;
  return [...flagsCarried({ agent: session.agent, model, provider }, session.agent), ...asked];
}

async function stop(address: string): Promise<void> {
  if (await stopHostAsync(address)) return;
  const until = Date.now() + stopWithin;
  while (Date.now() < until) {
    if ((await inspectHostAsync(address)).phase === "ended") return;
    await delay(100);
  }
  throw new Error(`${address} has not confirmed exit.`);
}
