import type { PluginWorkflows, WorkflowSettings } from "./plugin-api.ts";

const hooks = [
  "list", "start", "starting", "firstLaunch", "handoff", "canRetire", "tick", "endPhase", "retry",
  "bind", "definition", "lock", "migrate", "inventory", "wake", "woken", "recover", "exited",
  "retire", "choose", "archive", "history", "line", "activity", "act", "dismiss",
] satisfies (keyof Omit<PluginWorkflows, "settings" | "reset">)[];
const settingsHooks = ["path", "read", "blank", "check", "save", "rename", "revisions", "revision"] satisfies (keyof Omit<WorkflowSettings, "says" | "lint" | "hints">)[];
const optionalSettingsHooks = ["lint", "hints"] satisfies (keyof WorkflowSettings)[];

export function workflowsOf(value: unknown): PluginWorkflows | string | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object") return "workflows must be an object.";
  const record = value as Record<string, unknown>;
  for (const hook of hooks) {
    if (typeof record[hook] !== "function") return `workflows needs a ${hook} function.`;
  }
  if (record.reset !== undefined && typeof record.reset !== "function") return "workflows.reset must be a function.";
  const settings = record.settings as Record<string, unknown> | undefined;
  if (!settings || typeof settings !== "object") return "workflows needs settings.";
  if (typeof settings.says !== "string") return "workflows.settings needs says text.";
  for (const hook of settingsHooks) {
    if (typeof settings[hook] !== "function") return `workflows.settings needs a ${hook} function.`;
  }
  for (const hook of optionalSettingsHooks) {
    if (settings[hook] !== undefined && typeof settings[hook] !== "function") return `workflows.settings.${hook} must be a function.`;
  }
  return value as PluginWorkflows;
}
