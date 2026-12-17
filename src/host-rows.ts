import { inspectHost, isHost, hostLive, type HostState } from "./session-host.ts";
import { current, readReport, type SessionRecord } from "./session-record.ts";
import type { Record_ } from "./line.ts";
import { machineJournalHasChild, journalTail, type JournalSession } from "./journal.ts";
import { byFile, harnesses, stateDir } from "./harness-plugins.ts";

export function activeHost(record: SessionRecord): record is SessionRecord & { run: { pane: string } } {
  return current.includes(record.state) && isHost(record.run.pane);
}

export function hostRows(records: SessionRecord[], scannedRows: Record_[], inspect = inspectHost) {
  const facts: Record<string, HostState> = {};
  const transcripts = new Set<string>();
  const rows = new Map<string, { record: SessionRecord; row: JournalSession & Record_ }>();
  for (const record of records) {
    if (!activeHost(record)) continue;
    const { pane, worktree: cwd, startedAt } = record.run;
    const state = inspect(pane);
    facts[record.id] = state;
    if (!hostLive(state)) continue;
    const pid = state.pid!;
    const report = readReport(record.id);
    const sessionId = report?.harnessId ?? record.harnessId ?? `record:${record.id}`;
    const machine = record.run.machine;
    const scanned = !byFile(record.agent) ? scannedRows.find(r => r.agent === record.agent && r.machine === machine && r.pid === pid && r.sessionId === sessionId) : undefined;
    const plugin = harnesses().get(record.agent);
    const childProcess = report?.driver ? report.childProcess : plugin?.resumeBy === "transcript" && machine && report?.pid ? machineJournalHasChild(machine, report.pid, sessionId, startedAt, stateDir(plugin)) : undefined;
    const transcript = byFile(record.agent) ? report?.transcript ?? record.transcript : undefined;
    if (transcript) transcripts.add(transcript);
    const tail = transcript ? journalTail(transcript) : undefined;
    const status = state.phase === "ready" ? report?.activity ?? scanned?.status ?? "running" : state.phase === "started" ? "starting" : state.phase;
    rows.set(pane, { record, row: { ...scanned, ...(machine ? { machine } : {}), pid, sessionId, cwd, startedAt, address: pane, tmux: pane, status, childProcess, statusUpdatedAt: report?.at ?? startedAt,
      ...(report?.driver ? { driver: report.driver } : {}),
      tail: { steps: [], model: record.model, effort: record.effort, ...(report?.driver ? tail : { lastWords: tail?.lastWords, context: tail?.context, spokeAt: tail?.spokeAt }) },
      file: scanned?.file ?? "", seenAt: report?.at ?? startedAt } });
  }
  return { facts, rows, transcripts };
}
