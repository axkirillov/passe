import { launcher } from "./launch-record.ts";
import { adapterFor, addressBackend } from "./multiplexer-plugins.ts";
import type { PaneServer, Session } from "./plugin-api.ts";
import { ensureRecord } from "./record-steps.ts";
import { changeState, recordOfHarness } from "./session-record.ts";

export function sessionsForBackend(id: string, sessions: Session[]): Session[] {
  return sessions.filter(session => session.address !== undefined && addressBackend(session.address) === id);
}

export function paneServer(id: string, live: Session[], refresh: () => void, bringBack: (ids: Set<string>, message: string) => Promise<string[]>): PaneServer {
  const adapter = adapterFor(id);
  if (adapter.kind !== "pane" || !adapter.run) throw new Error(`The ${id} plugin does not offer a command runner.`);
  const sessions = sessionsForBackend(id, live);
  return {
    sessions,
    refresh,
    run: adapter.run,
    markLost(reason) {
      for (const session of sessions) markLost(session, reason);
    },
    undoLost(reason, cause) {
      for (const session of sessions) undoLost(session, reason, cause);
    },
    reopen: message => bringBack(new Set(sessions.map(session => session.sessionId)), message),
  };
}

function markLost(session: Session, reason: string): void {
  try {
    const record = ensureRecord(session);
    changeState(record.id, "lost", { cause: reason, by: launcher(), detail: { pid: session.pid } }, { reason, differences: {} });
  } catch (error) {
    process.stderr.write(`passe: session record: could not mark ${session.worktree} as lost: ${error instanceof Error ? error.message : String(error)}\n`);
  }
}

function undoLost(session: Session, reason: string, cause: string): void {
  try {
    const record = recordOfHarness(session.sessionId);
    if (record?.state !== "lost" || record.reason !== reason) return;
    changeState(record.id, "starting", { cause, by: launcher() }, { reason: undefined });
  } catch (error) {
    process.stderr.write(`passe: session record: could not put ${session.worktree} back: ${error instanceof Error ? error.message : String(error)}\n`);
  }
}
