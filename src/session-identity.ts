import type { Session } from "./line.ts";
import { isHost } from "./session-host.ts";

export type Identity = Pick<Session, "pid" | "sessionId" | "address" | "cwd" | "agent">;
export type Owner = Omit<Identity, "pid">;

export function matches(session: Owner, owner?: Owner): boolean {
  if (!owner || session.sessionId !== owner.sessionId || session.cwd !== owner.cwd || session.agent !== owner.agent) return false;
  return session.address === owner.address || (!isHost(owner.address) && !isHost(session.address));
}
