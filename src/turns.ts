import { harnesses } from "./harness-plugins.ts";
import type { Turn } from "./plugin-api.ts";
export type { Turn };


export function turns(cwds: string[], since: number): Turn[] {
  return [...harnesses().values()].flatMap(plugin => plugin.turns?.(cwds, since) ?? []);
}
