import { harnessFor } from "./harness-plugins.ts";
import type { Agent } from "./agent.ts";
import type { Session } from "./line.ts";
import { changeState, createRecord, readRecord, recordOfHarness, updateRecord, type By, type SessionRecord } from "./session-record.ts";
import { onMachine } from "./machine.ts";

export type Launching = {
  agent: Agent;
  cwd: string;
  harnessId?: string;
  task?: string;
  previousHarnessId?: string;
  previousRecord?: string;
  wake?: SessionRecord["run"]["wake"];
  flags?: readonly string[];
  address?: string;
  transcript?: string;
};

export function launcher(): By {
  return process.versions.electron ? "window" : "command";
}

export function flagValue(flags: readonly string[], name: string): string | undefined {
  for (let i = 0; i < flags.length; i++) {
    if (flags[i] === name) return flags[i + 1];
    if (flags[i]!.startsWith(`${name}=`)) return flags[i]!.slice(name.length + 1);
  }
  return undefined;
}

export function recordLaunch(launching: Launching, now = Date.now()): SessionRecord | undefined {
  return quietly("record the launch", () => {
    const flags = launching.flags ?? [];
    const previous = launching.previousRecord ?? (launching.previousHarnessId ? recordOfHarness(launching.previousHarnessId)?.id : undefined);
    const machine = onMachine(launching.cwd)?.machine;
    return createRecord({
      origin: "launched",
      agent: launching.agent,
      reporting: true,
      ...(launching.transcript ? { transcript: launching.transcript } : {}),
      ...(launching.harnessId ? { harnessId: launching.harnessId } : {}),
      ...(launching.task ? { task: launching.task } : {}),
      ...(previous ? { previous } : {}),
      ...optional("model", flagValue(flags, "--model")),
      ...optional("effort", flagValue(flags, harnessFor(launching.agent).model.effortFlag)),
      run: { worktree: launching.cwd, ...(launching.wake ? { wake: launching.wake } : {}), ...(launching.address ? { pane: launching.address } : {}), ...(machine ? { machine } : {}), startedAt: now },
    }, { cause: "launched", by: launcher() }, now);
  });
}

export function recordPane(record: SessionRecord | undefined, pane: string): void {
  if (!record) return;
  quietly("record the pane", () => updateRecord(record.id, { run: { ...record.run, pane } }, { cause: "pane opened", by: launcher(), detail: { pane } }));
}

export function recordProcess(record: SessionRecord | undefined, pid: number, pane?: string): void {
  if (!record) return;
  quietly("record the process", () => updateRecord(record.id, { run: { ...record.run, pid, ...(pane ? { pane } : {}) } }, { cause: "process started", by: launcher(), detail: { pid, ...(pane ? { pane } : {}) } }));
}

export function recordFound(record: SessionRecord | undefined, session: Session, transcript: () => string | undefined, task?: string): void {
  if (!record) return;
  quietly("record the found session", () => {
    const run = readRecord(record.id)?.run ?? record.run;
    const file = silently(transcript);
    return changeState(record.id, "live", { cause: "found by scan at launch", by: launcher() }, {
      harnessId: session.sessionId,
      ...(file ? { transcript: file } : {}),
      ...(task ? { task } : {}),
      run: { ...run, pid: session.pid, ...(session.host?.guestBoot ? { guestBoot: session.host.guestBoot } : {}), ...(session.address ? { pane: session.address } : {}) },
    });
  });
}

export function recordFailed(record: SessionRecord | undefined, why: string): void {
  if (!record) return;
  quietly("record the failed launch", () => changeState(record.id, "lost", { cause: "launch failed", by: launcher() }, { reason: why }));
}

function optional<K extends string>(key: K, value: string | undefined): Partial<Record<K, string>> {
  return value ? ({ [key]: value } as Record<K, string>) : {};
}

function silently<T>(act: () => T): T | undefined {
  try { return act(); } catch { return undefined; }
}

function quietly<T>(what: string, act: () => T): T | undefined {
  try { return act(); }
  catch (error) {
    process.stderr.write(`passe: session record: could not ${what}: ${error instanceof Error ? error.message : String(error)}\n`);
    return undefined;
  }
}
