import type { Probe, SettingsProblem as Problem } from "passe/plugin-api";
import { parse as parseWorkflow, problems as workflowProblems } from "./workflow.ts";
import { host } from "./host.ts";

export function lintWorkflow(text: string): Problem[] {
  return workflowProblems(text);
}

export async function checkWorkflow(text: string, saved: string | null, probe: Probe): Promise<Problem[]> {
  const found = lintWorkflow(text);
  if (found.length) return found;
  const parsed = parseWorkflow(text);
  if ("why" in parsed) return [{ text: parsed.why }];
  const old = saved === null ? null : parseWorkflow(saved);
  const use = (p: { agent: string; model: string; name: string }) => ({ who: `Phase ${p.name}`, agent: host.harnessOf(p.agent), spec: p.model });
  return host.problems(parsed.phases.map(use), old && "phases" in old ? old.phases.map(use) : [], probe);
}
