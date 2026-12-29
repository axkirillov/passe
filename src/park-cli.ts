import { resolve } from "node:path";

import { scan, type Line } from "./line.ts";
import type { Result } from "./lifecycle.ts";
import { park, wakeAsParked as wake } from "./parking.ts";
import { read, type Parked, type WakeWords } from "./parked.ts";
import { readRecord } from "./session-record.ts";
import { pasteLater, type SendLater } from "./send.ts";

type Named = { cwd: string; worktree: string; repo?: string };

export const parkOtherUsage = "usage: passe park <worktree> — ask that running session to write its note and park; or, inside a session, passe park --message <file.md>";
export type Target = { kind: "running"; session: Line["sessions"][number] } | { kind: "parked"; row: Line["parked"][number] };

export function parkingSources(sessions: Line["sessions"]): Line["sessions"] {
  const byId = new Map(sessions.filter(s => s.recordId).map(s => [s.recordId!, s]));
  return sessions.filter(row => {
    if (!row.recordId || !sessions.some(s => s !== row && s.cwd === row.cwd)) return true;
    const child = readRecord(row.recordId);
    const source = child?.previous ? byId.get(child.previous) : undefined;
    if (!source?.recordId || source.cwd !== row.cwd || source.machine !== row.machine) return true;
    const parent = readRecord(source.recordId);
    return !(parent?.leaving?.intent === "handoff" || parent?.handedToHarness === row.sessionId);
  });
}

export const unparkUsage = "usage: passe unpark <worktree> [--message <file.md | text>] — bring a parked or scheduled session back on the model it was parked on, with the file's text, or the text itself, as a message";

export function pick<T extends Named>(rows: readonly T[], target: string, what: string, lister = `passe sessions ${what}`): T {
  const path = resolve(target);
  const found = rows.filter((row) => row.cwd === path || row.worktree === target || (row.repo && `${row.repo}/${row.worktree}` === target));
  if (found.length === 1) return found[0]!;
  if (!found.length) throw new Error(`no ${what} session is ${target}; ${lister} lists them.`);
  throw new Error(`${target} names ${found.length} ${what} sessions (${found.map((row) => row.cwd).join(", ")}); name one by its path.`);
}

export const pasteInto: SendLater = async (session, text) => session.address ? pasteLater(session.address, text) : { ok: false, why: `${session.worktree} has no pane to send to.` };

export async function parkOther(target: string, line: Line = scan(), send: SendLater = pasteInto): Promise<Result> {
  const session = pick(parkingSources(line.sessions), target, "running");
  if (session.parking || session.archiving) return { ok: true, note: `${session.worktree} is already being ${session.archiving ? "archived" : "parked"}.` };
  return park(session, send);
}

export async function unparkNamed(target: string, message?: WakeWords, line: Line = scan(), bringBack: (record: Parked, message?: WakeWords) => Promise<Result> = (record, words) => wake(record, undefined, words)): Promise<Result> {
  const row = pick([...line.parked, ...line.scheduled], target, "parked");
  return bringBack(read(row.key) ?? row, message);
}
