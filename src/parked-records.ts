import { setImmediate as nextTurn } from "node:timers/promises";

import { allWithoutNotes as stopRequests, ownsRequest } from "./parked.ts";
import { allRecords, changeState } from "./session-record.ts";

const settleAfterMs = 24 * 60 * 60 * 1000;

export async function endReplacedParks(now = Date.now()): Promise<string[]> {
  const records = allRecords();
  const parked = records.filter(record => record.state === "parked");
  if (!parked.length) return [];
  const replacedAt = new Map<string, number>();
  for (const { previous, run } of records) {
    if (previous) replacedAt.set(previous, Math.max(replacedAt.get(previous) ?? 0, run.startedAt));
  }
  const stops = stopRequests();
  const ended: string[] = [];
  for (const record of parked) {
    if (now - Math.max(record.since, replacedAt.get(record.id) ?? 0) < settleAfterMs) continue;
    if (stops.some(stop => ownsRequest(record, stop))) continue;
    if (changeState(record.id, "ended", { cause: "no longer parked", by: "window" }, {}, now).ok) ended.push(record.id);
    await nextTurn();
  }
  return ended;
}
