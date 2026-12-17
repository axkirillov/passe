import { harnesses } from "./harness-plugins.ts";

export type Turn = { start: number; end: number };

export function turns(cwds: string[], since: number): Turn[] {
  return [...harnesses().values()].flatMap(plugin => plugin.turns?.(cwds, since) ?? []);
}
