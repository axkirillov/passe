import type { Agent, Session } from "./line.ts";
import { harnessOf, modelOf, type TaskChoice } from "./agent.ts";
import { pickFlags } from "./models.ts";
import { flagsCarried, handoffSession, type Result, type Runtime } from "./lifecycle.ts";

export { transcriptChain } from "./handoff-context.ts";
export type Moved = Result;

export function movable(session: Session, target: TaskChoice): string | undefined {
  if (typeof target === "object") return session.address ? undefined : "that session has no pane to change its settings.";
  const agent = harnessOf(target);
  if (session.agent === agent) return `this session already uses ${agent}.`;
  if (!session.address) return `that session has no pane to move ${agent} into.`;
  return undefined;
}

export async function moveTo(session: Session, target: TaskChoice, io?: Runtime): Promise<Moved> {
  const why = movable(session, target);
  if (why) return { ok: false, why };
  const agent = harnessOf(target);
  const model = modelOf(target);
  const flags = typeof target === "object" ? pickFlags(target) : model ? ["--model", model, ...flagsCarried(session, agent)] : undefined;
  return handoffSession(session, { agent, flags, chosen: true }, io);
}
