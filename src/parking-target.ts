import { setTimeout as delay } from "node:timers/promises";
import { scanAsync, type Session } from "./line.ts";
import type { Result } from "./lifecycle.ts";
import { current, readRecord, type SessionRecord } from "./session-record.ts";

export type ParkingLookup = {
  sessions?: () => Promise<Session[]>;
  missing?: boolean;
  wait?: () => Promise<void>;
  within?: number;
};

type Attempt = Result | { ok: false; why: string; refusedId: string };

export function sameParkingSession(a: Session, b: Session): boolean {
  return a.sessionId === b.sessionId && a.pid === b.pid && a.agent === b.agent && a.cwd === b.cwd && a.machine === b.machine && (!a.recordId || !b.recordId || a.recordId === b.recordId);
}

function matches(record: SessionRecord, row: Session): boolean {
  return row.recordId === record.id && row.sessionId === record.harnessId && row.cwd === record.run.worktree && row.agent === record.agent && row.pid === record.run.pid;
}

export async function withParkingTarget(source: Session, attempt: (row: Session) => Promise<Attempt>, lookup: ParkingLookup): Promise<Result> {
  const until = Date.now() + (lookup.within ?? 30_000);
  const sessions = lookup.sessions ?? (async () => (await scanAsync()).sessions);
  const wait = lookup.wait ?? (() => delay(200));
  const retry = { ok: false as const, why: `Passe could not confirm the handoff for ${source.worktree}. Check the current session and try again.` };
  let id = source.recordId;
  let visible = !lookup.missing;
  let row = source;
  let refused = false;
  for (;;) {
    const record = id ? readRecord(id) : undefined;
    if (id && (!record || record.agent !== source.agent || record.run.worktree !== source.cwd ||
      (record.harnessId && record.harnessId !== source.sessionId) || (record.run.pid !== undefined && record.run.pid !== source.pid))) return retry;
    if (record?.state === "leaving" && record.leaving?.intent === "handoff") {
      if (Date.now() >= until) return { ok: false, why: `${source.worktree} is still handing off. Try again once it finishes.` };
      await wait();
      visible = false;
      continue;
    }
    if (record?.state === "ended" && record.handedToHarness) {
      const successors = (await sessions()).filter(s => {
        if (s.sessionId !== record.handedToHarness || s.cwd !== source.cwd || s.machine !== source.machine || !s.recordId) return false;
        const child = readRecord(s.recordId);
        return child?.state === "live" && child.previous === record.id && !s.unseen && matches(child, s);
      });
      if (successors.length === 1) {
        const done = await attempt(successors[0]!);
        return "refusedId" in done ? retry : done;
      }
      if (successors.length || Date.now() >= until) return retry;
      await wait();
      continue;
    }
    if (record && !current.includes(record.state)) return retry;
    if (!visible) {
      const found = (await sessions()).find(s => sameParkingSession(s, source));
      if (!found) return retry;
      row = id ? { ...found, recordId: id } : found;
    }
    const done = await attempt(row);
    if (!("refusedId" in done)) return done;
    if (refused) return { ok: false, why: done.why };
    const blocked = readRecord(done.refusedId);
    if (!blocked || !(blocked.leaving?.intent === "handoff" || blocked.handedToHarness || blocked.state === "live")) return { ok: false, why: done.why };
    id = done.refusedId;
    visible = false;
    refused = true;
  }
}
