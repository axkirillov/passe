import { waiting as bundled } from "../plugins/waiting/index.ts";

export type Waiting = typeof bundled;
export type StopAsk = { how: "park" } | Parameters<Waiting["askToWait"]>[1];

export function waiting(): Waiting {
  return bundled;
}
