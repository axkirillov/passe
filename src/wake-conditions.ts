import type { PendingStart, PluginWaiting, WaitingApi, WakeCondition } from "./plugin-api.ts";

export function extendWaiting(base: PluginWaiting, api: WaitingApi, conditions: readonly WakeCondition[]): PluginWaiting {
  const match = (record: PendingStart) => conditions.find(condition => condition.matches(record.wake));
  return {
    ...base,
    groupOf: record => match(record) ? "waiting" : base.groupOf(record),
    printLine: (record, now) => match(record)?.row(record) ?? base.printLine(record, now),
    rowText: record => match(record)?.row(record) ?? base.rowText(record),
    historyLabel: record => match(record)?.row(record) ?? base.historyLabel(record),
    stopped: record => match(record)?.stopped?.(record) ?? base.stopped(record),
    wokenBecause: record => match(record)?.message(record) ?? base.wokenBecause(record),
    startsAtOnce: record => match(record)?.immediate ?? base.startsAtOnce(record),
    abandoned: (record, live) => match(record)?.abandoned?.(record, live) ?? base.abandoned(record, live),
    wakeDetail(record) {
      const shown = base.wakeDetail(record);
      const condition = match(record);
      return condition ? { ...shown, why: condition.why(record) } : shown;
    },
    async check(run) {
      const records = run.records ?? api.pending.waiting();
      const others: PendingStart[] = [];
      const ready: PendingStart[] = [];
      for (const record of records) {
        const condition = match(record);
        if (!condition) {
          others.push(record);
          continue;
        }
        if (record.readyAt !== undefined || run.busy?.has(record.key)) continue;
        const status = condition.status(record);
        if (status === "cancel") api.pending.clearWake(record.key);
        else {
          const checked = api.pending.checked(record.key, run.now, status === "ready");
          if (checked?.readyAt !== undefined) ready.push(checked);
        }
      }
      return [...await base.check({ ...run, records: others }), ...ready];
    },
    async parkOnUnansweredRelay(session, asked, send) {
      for (const condition of conditions) if (await condition.offer?.(api, session, asked, send)) return true;
      return base.parkOnUnansweredRelay(session, asked, send);
    },
  };
}
