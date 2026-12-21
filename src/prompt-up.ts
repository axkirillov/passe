import type { ActivityUpdate } from "./activity.ts";
import type { Session } from "./line.ts";

const promptUpPrefix = "prompt-up:";

export function promptUpUpdates(sessions: readonly Session[], reported: Map<string, string>): ActivityUpdate[] {
  const updates: ActivityUpdate[] = [];
  const up = new Set<string>();
  for (const session of sessions) {
    if (session.bucket !== "needsYou" || session.request || !session.address) continue;
    const id = `${promptUpPrefix}${session.sessionId}`;
    const title = `${session.named ?? session.worktree} — ${session.stalled ? "stuck archiving" : "prompt up"}`;
    const detail = session.stalled ? session.detail : session.waitingFor;
    const said = JSON.stringify([title, detail, session.address]);
    up.add(id);
    if (reported.get(id) === said) continue;
    reported.set(id, said);
    updates.push({ id, state: "attention", title, pane: session.address, ...(detail ? { detail } : {}) });
  }
  for (const id of reported.keys()) {
    if (up.has(id)) continue;
    reported.delete(id);
    updates.push({ id, state: "attention", title: "", gone: true });
  }
  return updates;
}
