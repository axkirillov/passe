import { defaultHarness, defaultModelId, defaultPick, modelFor, modelPick, models, type ModelPick } from "./models.ts";
import { profile } from "./harness-models.ts";

export type Agent = string;
export type TaskAgent = string;
export type TaskChoice = TaskAgent | ModelPick;

export function agentName(agent: TaskChoice): string {
  if (typeof agent !== "string") return `${modelFor(agent.model).label} ${agent.effort}${agent.chrome ? " with Chrome" : ""}`;
  return profile(agent)?.label ?? models.find(m => m.id === agent)?.label ?? agent;
}

export function choiceOf(value: unknown): TaskChoice | null {
  return taskAgentOf(value) ?? modelPick(value);
}

export function pickOf(chosen = defaultHarness()): ModelPick {
  return defaultPick(profile(chosen) ? defaultModelId(chosen) : chosen);
}

export function taskAgentOf(value: unknown): TaskAgent | null {
  return typeof value === "string" && (profile(value) || models.some(m => m.id === value)) ? value : null;
}

export function harnessOf(chosen: TaskChoice): Agent {
  if (typeof chosen !== "string") return modelFor(chosen.model).agent;
  return profile(chosen) ? chosen : models.find(m => m.id === chosen)?.agent ?? chosen;
}

export function modelOf(chosen: TaskChoice): string | undefined {
  if (typeof chosen !== "string") return modelFor(chosen.model).spec;
  return profile(chosen) ? undefined : modelFor(chosen).spec;
}
