import { requestSource } from "./request-source.ts";
import type { QueuedRequest as Waiting } from "./plugin-api.ts";

import { visibleCards, readVisibleCards, type OnPaused } from "./card-pause.ts";
import { cards, readCards } from "./cards.ts";

export type { Waiting };

const ranks = { top: 0, normal: 1 } as const;

export function inOrder(waiting: Waiting[]): Waiting[] {
  return waiting.sort((a, b) => ranks[a.rank] - ranks[b.rank] || a.at - b.at || (a.askedAt ?? a.at) - (b.askedAt ?? b.at) || a.pid - b.pid);
}

export function userQueue(): Waiting[] {
  return inOrder([...requestSource()?.queue.list() ?? [], ...visibleCards(cards())]);
}

export function allRequests(): Waiting[] {
  return inOrder([...requestSource()?.queue.list() ?? [], ...cards()]);
}

export async function readUserQueue(onPaused?: OnPaused): Promise<Waiting[]> {
  const [requests, waitingCards] = await Promise.all([requestSource()?.queue.read() ?? [], readCards().then(cards => readVisibleCards(cards, Date.now(), onPaused))]);
  return inOrder([...requests, ...waitingCards]);
}
