import type { QueuedRequest as Waiting } from "./plugin-api.ts";

export type Front = {
  head?: Waiting;
  asked: string | null;
};

export function front(waiting: Waiting[], after: number, asked: string | null): Front {
  const inLine = waiting.filter((t) => t.at > after);
  const named = asked === null ? undefined : inLine.find((t) => t.name === asked);
  return { head: named ?? inLine[0], asked: named ? asked : null };
}
