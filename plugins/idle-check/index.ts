import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import type { IdleCheckApi, IdleSession, PluginIdleCheck } from "../../src/plugins.ts";

export type IdleCheckSettings = { enabled: boolean; after: number; message: string; phaseMessage: string };

export const defaults: IdleCheckSettings = {
  enabled: true,
  after: 20,
  message: [
    "You are idle, and a session should not be idle until its task is finished.",
    "If it is finished, write why into a markdown file and run passe task done --message <file.md> in the background, as you would run relay.",
    "If it is not finished, carry on. If you need the user, ask through relay.",
  ].join(" "),
  phaseMessage: [
    "You are idle in the middle of the {phase} phase of the {workflow} workflow, and a session should not be idle until its phase is finished.",
    "If the phase is finished, update the log, write a short message for the next phase to a markdown file, and run `passe phase done --message <file.md>`. Do not ask the user whether to close the phase; that decision is yours.",
    "If it is not finished, carry on. If you need the user, ask through relay.",
  ].join(" "),
};

export function settingsOf(value: unknown): IdleCheckSettings {
  const settings: IdleCheckSettings = { ...defaults };
  if (value === undefined) return settings;
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("plugin.json must be an object.");
  const { enabled, after, message, phaseMessage } = value as Record<string, unknown>;
  if (enabled !== undefined) {
    if (typeof enabled !== "boolean") throw new Error("enabled must be true or false.");
    settings.enabled = enabled;
  }
  if (after !== undefined) {
    if (typeof after !== "number" || !Number.isFinite(after) || after < 0) throw new Error("after must be a number of seconds, 0 or more.");
    settings.after = after;
  }
  for (const [key, text] of [["message", message], ["phaseMessage", phaseMessage]] as const) {
    if (text === undefined) continue;
    if (typeof text !== "string" || !text.trim()) throw new Error(`${key} must be text.`);
    settings[key] = text;
  }
  return settings;
}

export function settingsFile(taskHome: string): string {
  return join(taskHome, "plugins", "idle-check", "plugin.json");
}

let cached: { file: string; stamp: number; settings: IdleCheckSettings } | undefined;

function readSettings(taskHome: string): IdleCheckSettings {
  const file = settingsFile(taskHome);
  const stamp = statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? -1;
  if (cached?.file === file && cached.stamp === stamp) return cached.settings;
  const settings = settingsOf(stamp < 0 ? undefined : JSON.parse(readFileSync(file, "utf8")));
  cached = { file, stamp, settings };
  return settings;
}

export function messageFor(session: IdleSession, settings: IdleCheckSettings): string {
  const workflow = session.workflow;
  if (workflow?.status !== "running") return settings.message;
  return settings.phaseMessage.replaceAll("{phase}", workflow.phase).replaceAll("{workflow}", workflow.name);
}

export const idleCheck: PluginIdleCheck = {
  nudge(session: IdleSession, passe: IdleCheckApi) {
    const settings = readSettings(passe.taskHome);
    if (!settings.enabled) return undefined;
    return { after: settings.after * 1000, message: messageFor(session, settings) };
  },
};
