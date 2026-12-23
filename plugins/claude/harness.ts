import { bind, host } from "./host.ts";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { records, forget, dropProjectLink } from "./records.ts";
import { transcriptFile, tail } from "./transcript.ts";
import { countClaude, subagentTranscripts } from "./tokens.ts";
import { turns } from "./turns.ts";
import { claudeConfigFile } from "./paths.ts";
import { prepareSkills } from "./skills.ts";
import { model } from "./model.ts";
import type { HarnessPlugin } from "passe/plugin-api";

export function trustClaude(cwd: string, config?: string): string | undefined {
  const at = host.onMachine(cwd);
  if (!at) return trustClaudeFolder(host.mainCheckout(cwd), config ?? claudeConfigFile());
  return trustClaudeFolder(host.insidePath(host.mainCheckout(cwd)), config ?? host.machinePath("machineClaudeConfig", at.machine));
}

export function trustClaudeFolder(checkout: string, config = claudeConfigFile()): string | undefined {
  const data = JSON.parse(readFileSync(config, "utf8"));
  if (data?.projects?.[checkout]?.hasTrustDialogAccepted === true) return undefined;
  const projects = { ...data.projects, [checkout]: { ...data.projects?.[checkout], hasTrustDialogAccepted: true } };
  const temporary = `${config}.passe.${process.pid}`;
  writeFileSync(temporary, JSON.stringify({ ...data, projects }, null, 2));
  renameSync(temporary, config);
  return checkout;
}

export function sessionSettings(): string {
  return join(host.agentDir(), "session-settings.json");
}

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

export function mergeSettings(base: Record<string, unknown>, more: Record<string, unknown>): Record<string, unknown> {
  const merged = { ...base };
  for (const [key, value] of Object.entries(more)) {
    const had = merged[key];
    merged[key] = isObject(had) && isObject(value) ? mergeSettings(had, value)
      : Array.isArray(had) && Array.isArray(value) ? [...had, ...value.filter(one => !had.includes(one))]
      : value;
  }
  return merged;
}

function settingsArgument(files: readonly string[], added: readonly Record<string, unknown>[]): string[] {
  if (!added.length && files.length <= 1) return files.flatMap(file => ["--settings", file]);
  const read = files.map(file => JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>);
  return ["--settings", JSON.stringify([...read, ...added].reduce(mergeSettings, {}))];
}

export function reportingSettings(id: string): string {
  try {
    let base: Record<string, unknown> = {};
    try { base = JSON.parse(readFileSync(sessionSettings(), "utf8")); } catch {}
    const baseEnv = base.env && typeof base.env === "object" && !Array.isArray(base.env) ? base.env as Record<string, unknown> : {};
    const report = [{ hooks: [{ type: "command", command: `node ${JSON.stringify(join(host.agentDir(), "hooks", "session-report.mjs"))}` }] }];
    const file = join(host.recordDir(id), "expo-settings.json");
    writeFileSync(file, JSON.stringify({
      ...base,
      disableBundledSkills: true,
      env: { ...baseEnv, ENABLE_CLAUDEAI_MCP_SERVERS: "false" },
      hooks: { SessionStart: report, SessionEnd: report },
    }, null, 2) + "\n");
    return file;
  } catch {
    return sessionSettings();
  }
}

export const harnessPlugin: HarnessPlugin = {
  bind, version: 1, model, resumeBy: "id", legacyDefault: true, prepareSkills,
  records, forget, dropProjectLink, transcriptFile, tail, turns,
  count: countClaude, additionalTranscripts: subagentTranscripts,
  matches: args => /^(?:\S*\/)?claude(?:\s|$)/.test(args.trimStart()),
  trust: (cwd, expo) => expo ? trustClaudeFolder(cwd) : trustClaude(cwd),
  env: env => host.withoutSessionMarkers(env),
  probe: { label: "Claude Code", args: spec => ["claude", "-p", "--model", spec, "--no-session-persistence", "--setting-sources", "", "--tools", "", "--strict-mcp-config", "Reply with the single word ok."] },
  apiError(text) {
    let last: string | undefined;
    for (const line of text.split("\n")) {
      try {
        const entry = JSON.parse(line);
        if (entry?.type === "system" && entry.subtype === "api_error") last = entry.error?.formatted ?? entry.error?.message ?? last;
      } catch {}
    }
    return last;
  },
  launch({ role, dirs, flags, settings, model, effort, sessionId, resume, commands, interactive, message, record }) {
    const env = {};
    const isolatedEnv = { ENABLE_CLAUDEAI_MCP_SERVERS: "false" };
    if (role === "expo") return { argv: [
      "claude", ...(interactive ? [] : ["-p"]), "--model", model!, "--effort", effort!, "--session-id", sessionId!, "--permission-mode", "auto", "--settings", record ? reportingSettings(record) : sessionSettings(),
      "--setting-sources", "", "--strict-mcp-config",
      "--allowed-tools=" + ["Read", "Glob", "Grep", ...commands!.map(command => `Bash(${command}:*)`)].join(","),
      "--disallowed-tools=Agent,Task,Workflow,Write,Edit,NotebookEdit", message!,
    ], env: isolatedEnv };
    if (resume && !/^[a-zA-Z0-9][a-zA-Z0-9-]{0,127}$/.test(resume)) throw new Error("the Claude resume reference must be a session id, not flags or a path.");
    const sources = [...dirs.extensions ?? [], dirs.agent].filter(Boolean);
    const files = sources.map(dir => join(dir, "session-settings.json")).filter(file => existsSync(file));
    const loaded = [...sources.flatMap(dir => ["--plugin-dir", dir]), ...settingsArgument(files, settings ?? [])];
    const extra = (dirs.extra ?? []).filter(entry => entry.manifest ?? existsSync(join(entry.pluginDir, ".claude-plugin", "plugin.json"))).flatMap(entry => ["--plugin-dir", entry.pluginDir]);
    return { argv: ["claude", ...(resume ? ["--resume", resume] : ["--session-id", sessionId!]), ...loaded, ...extra, ...flags, ...(message ? [message] : [])], env };
  },
};
