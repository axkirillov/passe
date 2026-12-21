import { line as relayLine, readLine as readRelayLine, type Waiting } from "@axkirillov/relay-contract/queue";

import { cards, readCards } from "./cards.ts";

export type { Waiting };

const ranks = { top: 0, normal: 1 } as const;

function inOrder(waiting: Waiting[]): Waiting[] {
  return waiting.sort((a, b) => ranks[a.rank] - ranks[b.rank] || a.at - b.at || a.pid - b.pid);
}

export function userQueue(): Waiting[] {
  return inOrder([...relayLine(), ...cards()]);
}

export async function readUserQueue(): Promise<Waiting[]> {
  const [relays, waitingCards] = await Promise.all([readRelayLine(), readCards()]);
  return inOrder([...relays, ...waitingCards]);
}
