import { readLineSnapshot, type LineReading } from "./line.ts";
import type { RoundInventory } from "./round-inventory.ts";

export type RefreshReading = LineReading & { inventory: RoundInventory };

export async function readRefreshSnapshot(
  signal: AbortSignal,
  readInventory: (signal: AbortSignal) => Promise<RoundInventory>,
  readLine: (signal: AbortSignal) => Promise<LineReading> = readLineSnapshot,
): Promise<RefreshReading> {
  const controller = new AbortController();
  const combined = AbortSignal.any([signal, controller.signal]);
  try {
    const [reading, inventory] = await Promise.all([readLine(combined), readInventory(combined)]);
    return { ...reading, inventory };
  } catch (error) {
    controller.abort();
    throw error;
  }
}
