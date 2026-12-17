import type { HarnessModel } from "./harness-models.ts";
import type { Plugins, Spec } from "./agent-launch.ts";

export type Launch = {
  role: "session" | "editor" | "expo";
  model?: string;
  effort?: string;
  flags: readonly string[];
  sessionId?: string;
  resume?: string;
  message?: string;
  interactive: boolean;
  commands?: readonly string[];
  record?: string;
  dirs: Plugins;
  taskHome: string;
  sessionsDir: string;
  stateDir: string;
};

export type HarnessPlugin = {
  version: 1;
  model: HarnessModel;
  resumeBy: "id" | "transcript";
  beforeWorktree?(target: { machine?: string; taskHome: string; run(argv: string[]): Promise<string> }): Promise<void>;
  launch(request: Launch): Spec;
  matches(args: string): boolean;
  sessionsDir?(): string;
  stateDir?(): string;
  trust?(cwd: string, expo: boolean): void;
  defaultModel?(): { provider: string; model: string } | undefined;
  resumeArgument?(args: string): string | undefined;
  legacyOwners?: string[];
  legacyAgent?: string;
  legacySessionsDir?(): string;
  legacyStateDir?(): string;
  legacyEffortFlag?: string;
  machineCommand?: string;
  records?(): import("./line.ts").Record_[];
  transcriptFile?(sessionId: string, cwd: string): string;
  tail?(file: string, cwd: string): import("./transcript.ts").Tail;
  forget?(session: Pick<import("./line.ts").Session, "pid" | "record" | "machine">): void;
  dropProjectLink?(worktree: string): void;
  turns?(cwds: string[], since: number): import("./turns.ts").Turn[];
  count?(text: string): import("./token-count.ts").TranscriptCount;
  additionalTranscripts?(path: string): string[];
  prepareSkills?(staging: string, name: string): void;
  usageContext?(): Record<string, string>;
  updates?: {
    label: string;
    every: number;
    check(env: NodeJS.ProcessEnv): Promise<import("./activity.ts").ActivityUpdate | undefined>;
    run(env: NodeJS.ProcessEnv): Promise<{ ok: true; detail: string } | { ok: false; why: string }>;
  };
  legacyDefault?: boolean;
  apiError?(text: string): string | undefined;
  env?(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv;
  probe?: { list: string[] } | { args(spec: string): string[]; label: string };
};
