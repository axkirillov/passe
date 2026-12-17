import { byFile, harnessFor, savedHarness } from "./harness-plugins.ts";
import { existsSync, lstatSync } from "node:fs";
import { join } from "node:path";

import type { Agent, Gone } from "./line.ts";
import { flagsCarried, openSession } from "./lifecycle.ts";
import { models, defaultHarness } from "./models.ts";
import { open as logFor } from "./log.ts";
import { launcher } from "./launch-record.ts";
import { journalConversationAt } from "./journal.ts";
import { conversationFile } from "./conversation.ts";
import { allRecords, updateRecord } from "./session-record.ts";

export type Restored = { ok: true } | { ok: false; why: string };

export async function restore(gone: Gone, launch = openSession, message?: string): Promise<Restored> {
  if (gone.hostNotice) return { ok: false, why: "The host did not confirm a recoverable session." };
  let result: Restored;
  try {
    const file = byFile(gone.agent) ? lostRecordsOf(gone).find(record => record.id === gone.record)?.transcript
      ?? conversationFile(gone.agent, gone.sessionId, gone.cwd) : undefined;
    const agent = savedHarness(gone.agent, file);
    harnessFor(agent);
    const current = { ...gone, agent };
    const missing = missingModel(current);
    result = missing
      ? { ok: false, why: `${missing} is no longer in the model list, so it was not reopened.` }
      : await reopen({ ...current, transcript: file, flags: flagsCarried(current, agent), message }, launch);
  } catch (error) {
    result = { ok: false, why: error instanceof Error ? error.message : String(error) };
  }
  if (result.ok) forget(gone);
  else noteRestoreProblem(gone, result.why);
  return result;
}

export function missingModel(gone: Pick<Gone, "agent" | "model" | "provider">): string | undefined {
  if (!gone.model) return undefined;
  const spec = byFile(gone.agent) && gone.provider ? `${gone.provider}/${gone.model}` : gone.model;
  const listed = models.some((model) => model.agent === gone.agent && (model.spec === spec || model.spec.endsWith(`/${spec}`)));
  return listed ? undefined : spec;
}

export async function reopen(session: { cwd: string; sessionId: string; agent?: Agent; transcript?: string; flags?: string[]; message?: string }, launch = openSession): Promise<Restored> {
  const why = whyNot(session.cwd);
  if (why) return { ok: false, why };
  try {
    const recorded = session.agent ?? defaultHarness();
    const file = byFile(recorded) ? session.transcript ?? conversationFile(recorded, session.sessionId, session.cwd) : undefined;
    const agent = savedHarness(recorded, file);
    harnessFor(agent);
    const resume = byFile(agent) ? file : session.sessionId;
    if (!resume || (file && journalConversationAt(file) !== session.sessionId)) return { ok: false, why: "the session transcript could not be found." };
    const result = await launch({ cwd: session.cwd, agent, resume, resumeId: session.sessionId, log: logFor(session.cwd), flags: session.flags, message: session.message });
    return result.ok ? { ok: true } : result;
  } catch (e) { return { ok: false, why: e instanceof Error ? e.message : String(e) }; }
}

export type Blocked = "nowhere" | "gone" | "notAWorktree";

export function blocking(cwd: string): Blocked | undefined {
  if (!cwd) return "nowhere";
  if (!existsSync(cwd)) return "gone";
  try { if (lstatSync(join(cwd, ".git")).isFile()) return undefined; } catch {}
  return "notAWorktree";
}

export function whyNot(cwd: string): string | undefined {
  switch (blocking(cwd)) {
    case "nowhere": return "there is no worktree in that transcript to open it in.";
    case "gone": return `${cwd} is not there any more, so there is nothing to open it in.`;
    case "notAWorktree": return `${cwd} is still there, but it is not a worktree — and a session is only ever opened in one.`;
  }
}

function lostRecordsOf(gone: Gone) {
  try { return allRecords().filter((record) => record.state === "lost" && record.harnessId === gone.sessionId); }
  catch { return []; }
}

function noteRestoreProblem(gone: Gone, why: string): void {
  for (const record of lostRecordsOf(gone)) {
    try { updateRecord(record.id, { restoreProblem: why }, { cause: `could not bring it back: ${why}`, by: launcher() }); }
    catch (e) { process.stderr.write(`passe: could not note why ${gone.worktree} did not reopen: ${String(e)}\n`); }
  }
}

export function forget(gone: Gone, now = Date.now()): void {
  for (const record of lostRecordsOf(gone)) {
    try { updateRecord(record.id, { dismissed: now }, { cause: "taken off the gone list", by: launcher() }, now); }
    catch (e) { process.stderr.write(`passe: could not forget ${gone.worktree}: ${String(e)}\n`); }
  }
}
