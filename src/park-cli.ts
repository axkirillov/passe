import { resolve } from "node:path";

import { scan, type Line } from "./line.ts";
import type { Result } from "./lifecycle.ts";
import { askToStop, park, type Stop } from "./parking.ts";
import { read, scheduleOn, type Wake } from "./parked.ts";
import { readRecord } from "./session-record.ts";
import { wake } from "./scheduling.ts";
import { waitingFor, when } from "./wake-times.ts";
import { pasteLater, type SendLater } from "./send.ts";

type Named = { cwd: string; worktree: string; repo?: string };

export const parkOtherUsage = "usage: passe park <worktree> — ask that running session to write its note and park; or, inside a session, passe park --message <file.md>";
export const scheduleOthersUsage = [
  "usage: passe schedule <worktree>… --at '<time>' | --until '<command>' --waiting-on '<plain words>' [--every <span>] | --when '<plain words>'",
  "  --at     a time: 30m, 2h, 1d, 14:30, thu 09:00 or 2026-11-26 09:00",
  "  --until  a shell command that exits 0 once the work can go on; --waiting-on says what it waits for, for the line",
  "  --every  how often to run the --until command: 30m, 2h or 1d; every minute when left out; the first check runs at once",
  "  --when   plain words; each running session turns them into its own command",
  "A running session writes its handoff and stops; a parked or scheduled one gets the new wake in place of its old one.",
].join("\n");

export type Asked = { at: number } | { command: string; waitingOn: string; everyMs?: number } | { words: string };

type Target = { kind: "running"; session: Line["sessions"][number] } | { kind: "parked"; row: Line["parked"][number] };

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

export function scheduleOthers(targets: readonly string[], asked: Asked, line: Line = scan(), send: SendLater = pasteInto): Promise<Result[]> {
  const rows = [
    ...parkingSources(line.sessions).map((session) => ({ cwd: session.cwd, worktree: session.worktree, repo: session.repo, target: { kind: "running", session } as Target })),
    ...[...line.parked, ...line.scheduled].map((row) => ({ cwd: row.cwd, worktree: row.worktree, repo: row.repo, target: { kind: "parked", row } as Target })),
  ];
  const picked = targets.map((name) => pick(rows, name, "running, parked or scheduled", "passe sessions").target);
  return Promise.all(picked.map((one) => (one.kind === "running" ? stopRunning(one.session, asked, send) : rewake(one.row.key, one.row.worktree, asked))));
}

async function stopRunning(session: Line["sessions"][number], asked: Asked, send: SendLater): Promise<Result> {
  if (session.parking || session.archiving) return { ok: false, why: `${session.worktree} is already being ${session.archiving ? "archived" : "parked"}; nothing was scheduled.` };
  const stop: Stop = "at" in asked ? { how: "snooze", at: asked.at } : "command" in asked ? { how: "until", ...asked } : { how: "schedule", condition: asked.words };
  return askToStop(session, stop, send);
}

function rewake(key: string, worktree: string, asked: Asked): Result {
  if ("words" in asked) return { ok: false, why: `${worktree} is not running, so nothing can turn plain words into a command; give it --at or --until.` };
  const next: Wake = "at" in asked ? { at: asked.at } : { command: asked.command, waitingOn: asked.waitingOn, ...(asked.everyMs === undefined ? {} : { everyMs: asked.everyMs }) };
  if (!scheduleOn(key, next)) return { ok: false, why: `${worktree} has no parking record any more; nothing was scheduled.` };
  return { ok: true, note: "at" in next ? `${worktree} is snoozed until ${when(next.at)}.` : `${worktree} is scheduled; it waits for: ${waitingFor(next)}.` };
}

export const unparkUsage = "usage: passe unpark <worktree> — bring a parked or scheduled session back on the model it was parked on";

export function pick<T extends Named>(rows: readonly T[], target: string, what: string, lister = `passe sessions ${what}`): T {
  const path = resolve(target);
  const found = rows.filter((row) => row.cwd === path || row.worktree === target || (row.repo && `${row.repo}/${row.worktree}` === target));
  if (found.length === 1) return found[0]!;
  if (!found.length) throw new Error(`no ${what} session is ${target}; ${lister} lists them.`);
  throw new Error(`${target} names ${found.length} ${what} sessions (${found.map((row) => row.cwd).join(", ")}); name one by its path.`);
}

const pasteInto: SendLater = async (session, text) => session.address ? pasteLater(session.address, text) : { ok: false, why: `${session.worktree} has no pane to send to.` };

export async function parkOther(target: string, line: Line = scan(), send: SendLater = pasteInto): Promise<Result> {
  const session = pick(parkingSources(line.sessions), target, "running");
  if (session.parking || session.archiving) return { ok: true, note: `${session.worktree} is already being ${session.archiving ? "archived" : "parked"}.` };
  return park(session, send);
}

export async function unparkNamed(target: string, line: Line = scan(), bringBack: typeof wake = wake): Promise<Result> {
  const row = pick([...line.parked, ...line.scheduled], target, "parked");
  return bringBack(read(row.key) ?? row);
}
