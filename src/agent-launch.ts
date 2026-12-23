import { randomUUID } from "node:crypto";

import { requestSource } from "./request-source.ts";
import { agentDir } from "./paths.ts";
import { pluginSkillDirs, type PluginSkillDir } from "./plugins.ts";
import { recordDir } from "./session-record.ts";
import { byFile, harnessFor, launchHarness, savedHarness, resumeFlags } from "./harness-plugins.ts";
import { flagValue } from "./launch-record.ts";
import { launchAdditions } from "./launch-hooks.ts";
import { unsettingSessionMarkers } from "./session-markers.ts";
import { launchPrefix, machineStateEnv, onMachine, runWords, sessionEnv } from "./machine.ts";
import type { Spec } from "./plugin-api.ts";
export type { Spec };

export type AgentStart = {
  agent: string;
  resume?: string;
  flags?: readonly string[];
  message?: string;
  record?: string;
  cwd?: string;
  task?: string;
  resumed?: boolean;
};

export type Plugins = { extensions?: readonly string[]; agent: string; extra?: readonly PluginSkillDir[] };

export function plugins(): Plugins {
  const dirs = requestSource()?.session?.directories?.() ?? {};
  return { ...dirs, extensions: Object.values(dirs).filter(Boolean), agent: agentDir(), extra: pluginSkillDirs() };
}

export function recordEnv(id: string): Record<string, string> {
  return { PASSE_SESSION: id, PASSE_SESSION_DIR: recordDir(id), ...requestSource()?.session?.env?.(id) };
}

export function agentSpec(start: AgentStart, dirs: Plugins = plugins(), newSessionId: () => string = randomUUID): Spec {
  const agent = byFile(start.agent) ? savedHarness(start.agent, start.resume) : start.agent;
  const flags = start.resume ? resumeFlags(agent, start.flags) : start.flags ?? [];
  const added = start.cwd
    ? launchAdditions({ harness: agent, cwd: start.cwd, ...(start.task && { task: start.task }), resumed: start.resumed ?? !!start.resume })
    : { flags: [], settings: [] };
  const spec = launchHarness(agent, {
    role: "session", interactive: true, resume: start.resume, dirs, flags: [...flags, ...added.flags], message: start.message,
    ...(added.settings.length && { settings: added.settings }),
    sessionId: !start.resume && !byFile(agent) ? newSessionId() : undefined,
    model: flagValue(flags, "--model"), effort: flagValue(flags, harnessFor(agent).model.effortFlag),
  });
  return { argv: spec.argv, env: { PASSE_TASK_ROUND: "", ...spec.env, ...(start.record ? recordEnv(start.record) : {}) } };
}

export function paneCommand(spec: Spec, cwd?: string): string {
  const at = cwd ? onMachine(cwd) : undefined;
  if (!at) return ["exec", ...unsettingSessionMarkers([...assignments(spec.env), ...spec.argv])].map(quote).join(" ");
  const env = { ...spec.env, ...machineStateEnv(at.machine, spec.env), ...sessionEnv(at.machine) };
  return ["exec", ...runWords(at.machine, unsettingSessionMarkers([...assignments(env), ...launchPrefix(at.machine), ...spec.argv]), { cwd: at.inside })].map(quote).join(" ");
}

function assignments(env: Record<string, string>): string[] {
  return Object.entries(env).map(([key, value]) => `${key}=${value}`);
}

export function quote(value: string): string {
  return "'" + value.replaceAll("'", "'\\''") + "'";
}
