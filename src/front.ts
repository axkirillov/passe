import type { QueuedRequest as Waiting } from "./plugin-api.ts";

export type Front = {
  head?: Waiting;
  asked: string | null;
};

export function front(waiting: Waiting[], after: number, asked: string | null): Front {
  const named = asked === null ? undefined : waiting.find((t) => t.name === asked);
  return { head: named ?? waiting.find((t) => t.at > after), asked: named ? asked : null };
}
