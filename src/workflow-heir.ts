import { isHost } from "./session-host.ts";
import type { SessionRecord } from "./session-record.ts";
import type { Session } from "./line.ts";
import type { Owner } from "./workflow-run.ts";

export function wokenOwner(owner: Owner | undefined, sessions: readonly Session[], records: readonly SessionRecord[]): Session | undefined {
  if (!owner || !isHost(owner.address)) return undefined;
  const parked = records.filter(record => record.state === "parked" && record.run.pane === owner.address && record.harnessId === owner.sessionId);
  if (parked.length !== 1) return undefined;
  const byId = new Map(records.map(record => [record.id, record]));
  const heirs = sessions.filter(session => session.cwd === owner.cwd && session.agent === owner.agent && session.recordId !== undefined &&
    byId.get(session.recordId)?.previous === parked[0].id);
  return heirs.length === 1 && sessions.filter(session => session.cwd === owner.cwd).length === 1 ? heirs[0] : undefined;
}
