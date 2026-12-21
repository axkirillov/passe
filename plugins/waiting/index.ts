import type { PendingStart, PluginWaiting, WaitingApi } from "passe/plugin-api";
import { decideWakes } from "./choices.ts";
import { checkSchedules, snooze } from "./checks.ts";
import { scheduleCli } from "./cli.ts";
import { wakeDetail } from "./detail.ts";
import { askToWait, stopped, wokenBecause } from "./messages.ts";
import { askToScheduleLongWait } from "./nudges.ts";
import { rowWait, stalledCheck, waitLine, wakeGroup } from "./times.ts";
import { steps } from "./steps.ts";
import { wakeOf } from "./wake.ts";

function historyLabel(record: PendingStart): string {
  const summary = rowWait(record);
  const wake = wakeOf(record.wake);
  return wake && "command" in wake && record.readyAt === undefined ? `Waiting for ${summary}` : summary;
}

export function waiting(passe: WaitingApi): PluginWaiting {
  return {
    steps,
    stopped,
    wokenBecause: (record) => wokenBecause(passe, record),
    abandoned: () => false,
    groups: [{ id: "scheduled", title: "scheduled", print: "with a wake time" }, { id: "waiting", title: "waiting", print: "with a wake condition" }],
    groupOf: (record) => wakeGroup(record.wake),
    printLine: waitLine,
    rowText: rowWait,
    stalledText: (record, now) => stalledCheck(record, now, passe.settings().everySeconds * 1000),
    historyLabel,
    startsAtOnce: () => false,
    askToWait: (session, ask, send, lookup) => askToWait(passe, session, ask, send, lookup),
    check: (run) => checkSchedules(passe, run),
    snooze: (key, at) => snooze(passe, key, at),
    decideWakes: (choices, until, available, wake, snoozeOne) => decideWakes(passe.isHarness, choices, until, available, wake, snoozeOne),
    wakeDetail: (record) => wakeDetail(passe, record),
    askToScheduleLongWait: (session, asked, lastSeen, send) => askToScheduleLongWait(passe, session, asked, lastSeen, send),
    offerPark: async () => false,
    cli: scheduleCli(passe),
  };
}
