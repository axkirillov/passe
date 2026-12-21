import type { Probe, SettingsProblem as Problem } from "passe/plugin-api";
import { parse as parseWorkflow } from "./workflow.ts";
import { host } from "./host.ts";

export async function checkWorkflow(text: string, saved: string | null, probe: Probe): Promise<Problem[]> {
  const parsed = parseWorkflow(text);
  if ("why" in parsed) return [{ text: `The file is not a valid workflow: ${parsed.why}` }];
  const old = saved === null ? null : parseWorkflow(saved);
  const use = (p: { agent: string; model: string; name: string }) => ({ who: `Phase ${p.name}`, agent: host.harnessOf(p.agent), spec: p.model });
  return host.problems(parsed.phases.map(use), old && "phases" in old ? old.phases.map(use) : [], probe);
}
