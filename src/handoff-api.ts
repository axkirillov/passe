export type NewSessionKind = "start" | "handoff" | "wake" | "reopen";

export type NewSession = {
  kind: NewSessionKind;
  task?: string;
  transcripts?: string;
  workflow: boolean;
  note?: string;
  said?: string;
  unread?: string;
};

export type SessionPluginContext = { taskHome: string };

export type HandoffPlugin = {
  version: 1;
  id: string;
  prompt(session: NewSession, passe: SessionPluginContext): string;
  request(before: string, passe: SessionPluginContext): string;
};

export type NewLog = { title: string; request?: string };

export type TaskLog = { dir: string; artifacts: string };

export type LogPlugin = {
  version: 1;
  id: string;
  newLog(task: NewLog, passe: SessionPluginContext): Record<string, string>;
  prompt(log: TaskLog, passe: SessionPluginContext): string;
  beforeLeaving(passe: SessionPluginContext): string;
};
