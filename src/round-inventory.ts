import { roundIds } from "./paths.ts";
import { expoCandidates, routedExpos, type ExpoCandidate, type ObservedExpo } from "./expo.ts";
import type { WorkflowInventory } from "./plugin-api.ts";
import { workflowsInUse } from "./workflows-use.ts";

export type RoundInventory = WorkflowInventory & { expos: ObservedExpo[]; routedExpos: ExpoCandidate[] };

export async function readRoundInventory(): Promise<RoundInventory> {
  const names = roundIds(true);
  const inventory = workflowsInUse()?.workflows.inventory(names) ?? { workflows: [] };
  return { ...inventory, expos: await expoCandidates(names), routedExpos: routedExpos(names) };
}
