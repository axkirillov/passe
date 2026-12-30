import type { PendingStart, PluginWaiting, WaitingApi, WakeCondition } from "./plugin-api.ts";

export function extendWaiting(base: PluginWaiting, api: WaitingApi, conditions: readonly WakeCondition[]): PluginWaiting {
  const match = (record: PendingStart) => conditions.find(condition => condition.matches(record.wake));
  const interrupted = (record: PendingStart) => conditions.some(condition => condition.interrupts?.(record));
  return {
    ...base,
    groupOf: record => match(record) ? "waiting" : base.groupOf(record),
    printLine: (record, now) => match(record)?.row(record) ?? base.printLine(record, now),
    rowText: record => match(record)?.row(record) ?? base.rowText(record),
    historyLabel: record => match(record)?.row(record) ?? base.historyLabel(record),
    stopped: record => match(record)?.stopped?.(record) ?? base.stopped(record),
    wokenBecause: record => {
      const condition = match(record);
      if (condition && condition.status(record) === "ready") return condition.message(record);
      if (interrupted(record)) return " An answered card woke it. Its own wake condition may not be met yet, so check it.";
      return condition?.message(record) ?? base.wokenBecause(record);
    },
    startsAtOnce: record => match(record)?.immediate || interrupted(record) || base.startsAtOnce(record),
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
        if (record.readyAt === undefined && !run.busy?.has(record.key) && interrupted(record)) {
          const woken = api.pending.checked(record.key, run.now, true, record);
          if (woken?.readyAt !== undefined) ready.push(woken);
          continue;
        }
        if (!condition) {
          others.push(record);
          continue;
        }
        if (record.readyAt !== undefined || run.busy?.has(record.key)) continue;
        const status = condition.status(record);
        if (status === "cancel") api.pending.clearWake(record.key);
        else if (status === "ready") {
          const checked = api.pending.checked(record.key, run.now, true, record);
          if (checked?.readyAt !== undefined) ready.push(checked);
        }
      }
      return [...await base.check({ ...run, records: others }), ...ready];
    },
    async offerPark(session, asked, send) {
      for (const condition of conditions) if (await condition.offer?.(api, session, asked, send)) return true;
      return base.offerPark(session, asked, send);
    },
  };
}
