import type { Result } from "../../src/lifecycle.ts";
import { scan, type Line, type Session } from "../../src/line.ts";
import { parkCaller } from "../../src/parking.ts";
import { scheduleOn, type Wake } from "../../src/parked.ts";
import { parkingSources, pasteInto, pick, type Target } from "../../src/park-cli.ts";
import { caller, report, splitFlag, splitMessage } from "../../src/session-cli.ts";
import type { SendLater } from "../../src/send.ts";
import { askToWait, rewoken } from "./messages.ts";
import { everyFormats, parseEvery, parseWhen } from "./times.ts";

export const scheduleOthersUsage = [
  "usage: passe schedule <worktree>… --at '<time>' | --until '<command>' --waiting-on '<plain words>' [--every <span>] | --when '<plain words>'",
  "  --at     a time: 30m, 2h, 1d, 14:30, thu 09:00 or 2026-11-26 09:00",
  "  --until  a shell command that exits 0 once the work can go on; --waiting-on says what it waits for, for the line",
  "  --every  how often to run the --until command: 30m, 2h or 1d; every minute when left out; the first check runs at once",
  "  --when   plain words; each running session turns them into its own command",
  "A running session writes its handoff and stops; a parked or scheduled one gets the new wake in place of its old one.",
].join("\n");

export type Asked = { at: number } | { command: string; waitingOn: string; everyMs?: number } | { words: string };

export function scheduleCaller(session: Session, command: string, waitingOn: string, note: string, everyMs?: number): Result {
  if (!command.trim()) return { ok: false, why: "give the shell command that exits 0 once the work can go on." };
  if (!waitingOn.trim()) return { ok: false, why: "give --waiting-on: what the session waits for, in plain words, as the line shows it." };
  return parkCaller(session, note, { command, waitingOn: waitingOn.trim(), ...(everyMs === undefined ? {} : { everyMs }) });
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
  return askToWait(session, "at" in asked ? { how: "snooze", at: asked.at } : "command" in asked ? { how: "until", ...asked } : { how: "schedule", condition: asked.words }, send);
}

function rewake(key: string, worktree: string, asked: Asked): Result {
  if ("words" in asked) return { ok: false, why: `${worktree} is not running, so nothing can turn plain words into a command; give it --at or --until.` };
  const next: Wake = "at" in asked ? { at: asked.at } : { command: asked.command, waitingOn: asked.waitingOn, ...(asked.everyMs === undefined ? {} : { everyMs: asked.everyMs }) };
  if (!scheduleOn(key, next)) return { ok: false, why: `${worktree} has no parking record any more; nothing was scheduled.` };
  return { ok: true, note: rewoken(worktree, next) };
}

export async function scheduleFromCli(args: string[], caller: () => Session): Promise<number> {
  if (!args.some((arg) => arg === "--message" || arg.startsWith("--message="))) return scheduleOthersFromCli(args);
  const usage = "usage: passe schedule '<command>' --waiting-on '<plain words>' [--every <span>] --message <file.md> — one shell command, quoted, that exits 0 once the work can go on; what it waits for, in plain words, for the line; how often to check it, 30m, 2h or 1d (every minute when left out; the first check runs at once); and the note for the next session.";
  const { rest: unflagged, message } = splitMessage(args, usage);
  const { rest: unwaited, value: waitingOn } = splitFlag(unflagged, "waiting-on", usage);
  const { rest, value: every } = splitFlag(unwaited, "every", usage);
  if (waitingOn === undefined || rest.length !== 1 || !rest[0].trim()) throw new Error(usage);
  return report(scheduleCaller(caller(), rest[0], waitingOn, message, every === undefined ? undefined : everyOf(every)));
}

async function scheduleOthersFromCli(args: string[]): Promise<number> {
  const flags = new Map<string, string>();
  const targets: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const token = args[i]!;
    const flag = /^--(at|until|waiting-on|every|when)(?:=(.*))?$/s.exec(token);
    if (!flag) {
      if (token.startsWith("-")) throw new Error(scheduleOthersUsage);
      targets.push(token);
      continue;
    }
    const value = flag[2] ?? args[++i];
    if (!value?.trim() || flags.has(flag[1]!)) throw new Error(scheduleOthersUsage);
    flags.set(flag[1]!, value.trim());
  }
  const at = flags.get("at"), until = flags.get("until"), waitingOn = flags.get("waiting-on"), every = flags.get("every"), words = flags.get("when");
  if (!targets.length || [at, until, words].filter((one) => one !== undefined).length !== 1 || (until === undefined) !== (waitingOn === undefined)) throw new Error(scheduleOthersUsage);
  if (every !== undefined && until === undefined) throw new Error(`--every goes with --until only.\n${scheduleOthersUsage}`);
  let asked: Asked;
  if (at !== undefined) {
    const time = parseWhen(at, Date.now());
    if (time === undefined) throw new Error(`"${at}" is not a time to come. Write 30m, 2h, 1d, 14:30, thu 09:00 or 2026-11-26 09:00.`);
    asked = { at: time };
  } else asked = until !== undefined ? { command: until, waitingOn: waitingOn!, ...(every === undefined ? {} : { everyMs: everyOf(every) }) } : { words: words! };
  const results = await scheduleOthers(targets, asked);
  for (const one of results) one.ok ? console.log(`passe: ${one.note}`) : console.error(`passe: ${one.why}`);
  return results.every((one) => one.ok) ? 0 : 1;
}

function everyOf(text: string): number {
  const everyMs = parseEvery(text);
  if (everyMs === undefined) throw new Error(`"${text}" is not a check cadence. Write ${everyFormats}.`);
  return everyMs;
}


export function scheduleCommand(args: string[]): Promise<number> {
  return scheduleFromCli(args, caller);
}
