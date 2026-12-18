import { recordsAt, type SessionRecord } from "./session-record.ts";
import type { Run } from "./workflow-run.ts";

export function exitConfirmed(record: SessionRecord): boolean {
  const exit = record.run.hostExit;
  const boot = record.run.guestBoot;
  return record.state === "ended" && record.dismissed === undefined && record.handedToHarness === undefined && !record.run.expectedExit &&
    !!exit && exit.phase === "ended" && exit.ready === true && (typeof exit.exitCode === "number" || typeof exit.signal === "number") &&
    !!boot && exit.guestBoot?.machineId === boot.machineId && exit.guestBoot.bootId === boot.bootId;
}

export function exitedOwner(run: Run, records: readonly SessionRecord[]): SessionRecord | undefined {
  const owner = run.owner;
  if (run.status !== "blocked" || run.orphaned === undefined || !owner?.address || run.pending || run.retiring) return undefined;
  const last = recordsAt(owner.cwd, records).at(-1);
  if (!last || last.harnessId !== owner.sessionId || last.agent !== owner.agent || last.run.pane !== owner.address) return undefined;
  return exitConfirmed(last) ? last : undefined;
}
