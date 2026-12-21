import type { SessionRecord } from "./session-record.ts";

export function exitConfirmed(record: SessionRecord): boolean {
  const exit = record.run.hostExit;
  const boot = record.run.guestBoot;
  return record.state === "ended" && record.dismissed === undefined && record.handedToHarness === undefined && !record.run.expectedExit &&
    !!exit && exit.phase === "ended" && exit.ready === true && (typeof exit.exitCode === "number" || typeof exit.signal === "number") &&
    !!boot && exit.guestBoot?.machineId === boot.machineId && exit.guestBoot.bootId === boot.bootId;
}
