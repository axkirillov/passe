import type { Agent } from "./agent.ts";
import { createRecord, type SessionRecord } from "./session-record.ts";

export function launchedInPane(pane: string, worktree = "/fixture", agent: Agent = "claude", run: Partial<SessionRecord["run"]> = {}): SessionRecord {
  return createRecord({ origin: "launched", agent, state: "live", run: { worktree, pane, startedAt: 0, ...run } }, { cause: "fixture", by: "window" });
}

export function launchedProcess(agent: Agent, harnessId: string, pid: number, worktree: string, run: Partial<SessionRecord["run"]> = {}): SessionRecord {
  return createRecord({ origin: "launched", agent, harnessId, state: "live", run: { worktree, pid, startedAt: 0, ...run } }, { cause: "fixture", by: "window" });
}
