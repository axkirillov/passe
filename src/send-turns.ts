import type { Session } from "./line.ts";
import type { Sent, SendLater } from "./send.ts";

export type Deliver = (session: Session, text: string, what: string) => Promise<Sent>;
export type InTurn = (sessionId: string, act: (send: SendLater) => Promise<unknown>, what?: string) => Promise<unknown> | undefined;

export function oneSendAtATime(sendingTo: Set<string>, deliver: Deliver): InTurn {
  return (sessionId, act, what = "a message from passe") => {
    if (sendingTo.has(sessionId)) return undefined;
    let claimed = false;
    const send: SendLater = (session, text) => {
      claimed = true;
      sendingTo.add(sessionId);
      return deliver(session, text, what);
    };
    return act(send).finally(() => {
      if (claimed) sendingTo.delete(sessionId);
    });
  };
}
