import type { ActivityUpdate } from "./activity.ts";
import type { Session } from "./line.ts";

const promptUpPrefix = "prompt-up:";

export function promptUpUpdates(sessions: readonly Session[], reported: Map<string, string>): ActivityUpdate[] {
  const updates: ActivityUpdate[] = [];
  const up = new Set<string>();
  for (const session of sessions) {
    if (session.bucket !== "needsYou" || session.relay || !session.address) continue;
    const id = `${promptUpPrefix}${session.sessionId}`;
    const title = `${session.named ?? session.worktree} — prompt up`;
    const said = JSON.stringify([title, session.waitingFor, session.address]);
    up.add(id);
    if (reported.get(id) === said) continue;
    reported.set(id, said);
    updates.push({ id, state: "attention", title, pane: session.address, ...(session.waitingFor ? { detail: session.waitingFor } : {}) });
  }
  for (const id of reported.keys()) {
    if (up.has(id)) continue;
    reported.delete(id);
    updates.push({ id, state: "attention", title: "", gone: true });
  }
  return updates;
}
