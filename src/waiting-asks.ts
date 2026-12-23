import { readFile } from "node:fs/promises";

import { askOf } from "./ask.ts";
import { pausedUntil, readVisibleCards, showWhilePaused } from "./card-pause.ts";
import { cards, readCards } from "./cards.ts";
import type { WaitingAsk, WaitingAsks } from "./plugin-api.ts";

export async function waitingAsks(kind: string): Promise<WaitingAsks> {
  const waiting = (await readCards()).filter(card => askOf(card.source)?.kind === kind);
  const shown = new Set((await readVisibleCards(waiting)).map(card => card.name));
  const asks = await Promise.all(waiting.map(async (card): Promise<WaitingAsk> => {
    const { file, sessionId } = askOf(card.source)!;
    const data: unknown = await readFile(`${file}.data.json`, "utf8").then(JSON.parse).catch(() => undefined);
    return { file, sessionId, at: card.at, hidden: !shown.has(card.name), data };
  }));
  const until = pausedUntil(kind);
  return { ...(until && { pausedUntil: until }), asks };
}

export function revealAsk(kind: string, file: string): boolean {
  const ask = askOf(file);
  if (ask?.kind !== kind || !cards().some(card => card.source && askOf(card.source)?.file === ask.file)) return false;
  if (pausedUntil(kind)) showWhilePaused(ask.file);
  return true;
}

type Watch = { kind: string; handler: (waiting: WaitingAsks) => void; last?: string };

export function askWatches(read = waitingAsks) {
  const watches = new Set<Watch>();
  let reading = false;

  async function refresh() {
    if (reading || !watches.size) return;
    reading = true;
    try {
      const current = [...watches];
      const kinds = [...new Set(current.map(watch => watch.kind))];
      const found = new Map(await Promise.all(kinds.map(async kind => [kind, await read(kind)] as const)));
      for (const watch of current) {
        const waiting = found.get(watch.kind)!;
        const next = JSON.stringify(waiting);
        if (!watches.has(watch) || watch.last === next) continue;
        watch.last = next;
        try { watch.handler(waiting); }
        catch (e) { process.stderr.write(`passe: a watcher of ${watch.kind} cards failed: ${String(e)}\n`); }
      }
    } catch (e) {
      process.stderr.write(`passe: the waiting cards could not be read: ${String(e)}\n`);
    } finally {
      reading = false;
    }
  }

  return {
    refresh,
    watch(kind: string, handler: (waiting: WaitingAsks) => void): () => void {
      const watch: Watch = { kind, handler };
      watches.add(watch);
      return () => { watches.delete(watch); };
    },
  };
}
