import { byFile } from "./harness-plugins.ts";
import { agentSpec, paneCommand, type Plugins } from "./agent-launch.ts";
import { conversationFile } from "./conversation.ts";
import type { Session } from "./line.ts";
import { taskAt } from "./log.ts";
import type { Restart } from "./rowmenu.ts";

export const restarted =
  "Passe restarted this session to change its effort. Every command that was running, in the foreground or in the background, was stopped. Start again whatever you still need, then carry on.";

export const chromeRestarted =
  "Passe restarted this session with Chrome. Every command that was running, in the foreground or in the background, was stopped. Start again whatever you still need, then carry on.";

export const answerGap = 1_000;

export type Kept = { want: Restart; answered?: number };

export function keep(kept: Kept, request: boolean, now: number): Kept {
  return request ? { want: kept.want } : { want: kept.want, answered: kept.answered ?? now };
}

export function due(kept: Kept, now: number): boolean {
  return kept.answered !== undefined && now - kept.answered >= answerGap;
}

export function cutOff(session: Pick<Session, "agent" | "status" | "childProcess">, afterRequest: boolean): boolean {
  return afterRequest || session.status !== "idle" || (byFile(session.agent) && session.childProcess === true);
}

export function resumeCommand(agent: string, target: string, flag: string, message?: string, dirs?: Plugins, cwd?: string, record?: string, task?: string): string {
  const flags = flag.split(/\s+/).filter(Boolean);
  return paneCommand(agentSpec({ agent, resume: target, flags, message, ...(record ? { record } : {}), ...(cwd ? { cwd } : {}), ...(task ? { task } : {}) }, dirs), cwd);
}

export function sessionResumeCommand(
  session: Pick<Session, "agent" | "sessionId"> & Partial<Pick<Session, "cwd" | "taskId">>,
  flag: string,
  message?: string,
  transcript: (sessionId: string) => string | undefined = id => conversationFile(session.agent, id, session.cwd ?? ""),
  record?: string,
): string | undefined {
  const target = byFile(session.agent) ? transcript(session.sessionId) : session.sessionId;
  if (!target) return undefined;
  const task = session.taskId ?? (session.cwd ? taskAt(session.cwd) : undefined);
  return resumeCommand(session.agent, target, flag, message, undefined, session.cwd, record, task);
}
