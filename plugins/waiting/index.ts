import { decideWakes } from "./choices.ts";
import { checkSchedules, snooze } from "./checks.ts";
import { wakeDetail } from "./detail.ts";
import { abandoned, askToWait, stopped, wokenBecause } from "./messages.ts";
import { askToScheduleLongWait, parkOnUnansweredRelay } from "./nudges.ts";
import { rowWait, waitLine, wakeGroup } from "./times.ts";
import type { Parked } from "../../src/parked.ts";

function historyLabel(record: Parked): string {
  const summary = rowWait(record);
  return record.wake && "command" in record.wake && record.readyAt === undefined ? `Waiting for ${summary}` : summary;
}

export const waiting = {
  stopped,
  wokenBecause,
  abandoned,
  groups: [{ id: "scheduled", print: "with a wake time" }, { id: "waiting", print: "with a wake condition" }] as const,
  groupOf: (record: Pick<Parked, "wake">): string | undefined => wakeGroup(record.wake),
  printLine: waitLine,
  historyLabel,
  startsAtOnce: (record: Parked): boolean => !!record.wake && "relay" in record.wake,
  askToWait,
  check: checkSchedules,
  snooze,
  decideWakes,
  wakeDetail,
  askToScheduleLongWait,
  parkOnUnansweredRelay,
};
