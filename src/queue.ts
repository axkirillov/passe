import type { QueuedRequest as Waiting } from "./plugin-api.ts";

export type QueueReads = {
  latest(): Waiting[];
  request(): void;
  forget(name: string): void;
};

export function queueReads(read: () => Promise<Waiting[]>, changed: () => void, first: Waiting[] = []): QueueReads {
  let latest = first;
  let reading = false;
  const forgotten = new Set<string>();
  return {
    latest: () => latest,
    request() {
      if (reading) return;
      reading = true;
      read()
        .then((next) => {
          for (const name of forgotten) if (!next.some((t) => t.name === name)) forgotten.delete(name);
          const kept = next.filter((t) => !forgotten.has(t.name));
          const differs = shape(kept) !== shape(latest);
          latest = kept;
          if (differs) changed();
        })
        .catch(() => {})
        .finally(() => {
          reading = false;
        });
    },
    forget(name) {
      forgotten.add(name);
      latest = latest.filter((t) => t.name !== name);
    },
  };
}

function shape(waiting: readonly Waiting[]): string {
  return JSON.stringify(waiting);
}
