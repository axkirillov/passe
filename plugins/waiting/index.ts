import { decideWakes } from "./choices.ts";
import { checkSchedules, snooze } from "./checks.ts";
import { wakeDetail } from "./detail.ts";
import { abandoned, askToWait, stopped, wokenBecause } from "./messages.ts";
import { askToScheduleLongWait, parkOnUnansweredRelay } from "./nudges.ts";
import { scheduleCommand } from "./cli.ts";
import { rowWait, stalledCheck, waitLine, wakeGroup } from "./times.ts";
import type { Parked } from "../../src/parked.ts";
import type { PluginCli } from "../../src/plugins.ts";
import type { PluginWaiting } from "../../src/waiting-api.ts";
import { waitingSettings } from "../../src/waiting-settings.ts";

function historyLabel(record: Parked): string {
  const summary = rowWait(record);
  return record.wake && "command" in record.wake && record.readyAt === undefined ? `Waiting for ${summary}` : summary;
}

export const waiting: PluginWaiting = {
  stopped,
  wokenBecause,
  abandoned,
  groups: [{ id: "scheduled", title: "scheduled", print: "with a wake time" }, { id: "waiting", title: "waiting", print: "with a wake condition" }],
  groupOf: (record: Pick<Parked, "wake">): string | undefined => wakeGroup(record.wake),
  printLine: waitLine,
  rowText: rowWait,
  stalledText: (record, now) => stalledCheck(record, now, waitingSettings().everySeconds * 1000),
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

export const cli: PluginCli = {
  name: "schedule",
  summary: "end a session and start the next one when a time comes or a command exits 0",
  run: (args) => scheduleCommand(args),
};
