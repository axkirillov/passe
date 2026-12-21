export type Wake = { command: string; waitingOn?: string; everyMs?: number } | { at: number } | { relay: string; document?: string };
export type WaitRequest = { condition: string };
export type Waits = { wake?: unknown; checkedAt?: number; readyAt?: number; parkedAt?: number };

export function wakeOf(value: unknown): Wake | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const one = value as { command?: unknown; waitingOn?: unknown; everyMs?: unknown; at?: unknown; relay?: unknown; document?: unknown };
  if (typeof one.command === "string" && one.command.trim()) {
    return {
      command: one.command,
      ...(typeof one.waitingOn === "string" && one.waitingOn.trim() ? { waitingOn: one.waitingOn } : {}),
      ...(typeof one.everyMs === "number" && Number.isFinite(one.everyMs) && one.everyMs >= 60_000 ? { everyMs: one.everyMs } : {}),
    };
  }
  if (typeof one.at === "number" && Number.isFinite(one.at)) return { at: one.at };
  if (typeof one.relay === "string" && one.relay) return { relay: one.relay, ...(typeof one.document === "string" && one.document ? { document: one.document } : {}) };
  return undefined;
}

export function waitRequestOf(value: unknown): WaitRequest | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const condition = (value as { condition?: unknown }).condition;
  return typeof condition === "string" && condition.trim() ? { condition: condition.trim() } : undefined;
}
