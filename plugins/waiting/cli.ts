import type { PendingStart, PluginCli, Result, SendLater, WaitingApi, WaitingSession as Session } from "passe/plugin-api";
import { askToWait, rewoken } from "./messages.ts";
import { everyFormats, parseEvery, parseWhen } from "./times.ts";
import { waitRequestOf, type Wake } from "./wake.ts";

export const scheduleOthersUsage = [
  "usage: passe schedule <worktree>… --at '<time>' | --until '<command>' --waiting-on '<plain words>' [--every <span>] | --when '<plain words>'",
  "  --at     a time: 30m, 2h, 1d, 14:30, thu 09:00 or 2026-11-26 09:00",
  "  --until  a shell command that exits 0 once the work can go on; --waiting-on says what it waits for, for the line",
  "  --every  how often to run the --until command: 30m, 2h or 1d; every minute when left out; the first check runs at once",
  "  --when   plain words; each running session turns them into its own command",
  "A running session writes its handoff and stops; a parked or scheduled one gets the new wake in place of its old one.",
].join("\n");

export type Asked = { at: number } | { command: string; waitingOn: string; everyMs?: number } | { words: string };

export function scheduleCaller(passe: WaitingApi, session: Session, command: string, waitingOn: string, note: string, everyMs?: number, asked?: PendingStart): Result {
  if (!command.trim()) return { ok: false, why: "give the shell command that exits 0 once the work can go on." };
  if (!waitingOn.trim()) return { ok: false, why: "give --waiting-on: what the session waits for, in plain words, as the line shows it." };
  const condition = waitRequestOf(asked?.waitRequest)?.condition;
  return passe.endCaller(session, note, { command, waitingOn: condition ?? waitingOn.trim(), ...(everyMs === undefined ? {} : { everyMs }) });
}

export async function scheduleOthers(passe: WaitingApi, targets: readonly string[], asked: Asked, send: SendLater = passe.send): Promise<Result[]> {
  const picked = await passe.find(targets);
  return Promise.all(picked.map((one) => (one.kind === "running" ? stopRunning(passe, one.session, asked, send) : rewake(passe, one.start.key, one.start.worktree, asked))));
}

async function stopRunning(passe: WaitingApi, session: Session, asked: Asked, send: SendLater): Promise<Result> {
  if (session.parking || session.archiving) return { ok: false, why: `${session.worktree} is already being ${session.archiving ? "archived" : "parked"}; nothing was scheduled.` };
  return askToWait(passe, session, "at" in asked ? { how: "snooze", at: asked.at } : "command" in asked ? { how: "until", ...asked } : { how: "schedule", condition: asked.words }, send);
}

function rewake(passe: WaitingApi, key: string, worktree: string, asked: Asked): Result {
  if ("words" in asked) return { ok: false, why: `${worktree} is not running, so nothing can turn plain words into a command; give it --at or --until.` };
  const next: Wake = "at" in asked ? { at: asked.at } : { command: asked.command, waitingOn: asked.waitingOn, ...(asked.everyMs === undefined ? {} : { everyMs: asked.everyMs }) };
  if (!passe.pending.setWake(key, next)) return { ok: false, why: `${worktree} has no parking record any more; nothing was scheduled.` };
  return { ok: true, note: rewoken(worktree, next) };
}

export async function scheduleFromCli(passe: WaitingApi, args: string[]): Promise<number> {
  if (!args.some((arg) => arg === "--message" || arg.startsWith("--message="))) return scheduleOthersFromCli(passe, args);
  const usage = "usage: passe schedule '<command>' --waiting-on '<plain words>' [--every <span>] --message <file.md> — one shell command, quoted, that exits 0 once the work can go on; what it waits for, in plain words, for the line; how often to check it, 30m, 2h or 1d (every minute when left out; the first check runs at once); and the note for the next session.";
  const { rest: unflagged, file } = splitMessage(args, usage);
  const { rest: unwaited, value: waitingOn } = splitFlag(unflagged, "waiting-on", usage);
  const { rest, value: every } = splitFlag(unwaited, "every", usage);
  if (waitingOn === undefined || rest.length !== 1 || !rest[0].trim()) throw new Error(usage);
  const session = passe.caller();
  return report(scheduleCaller(passe, session, rest[0], waitingOn, passe.readMessage(file), every === undefined ? undefined : everyOf(every), passe.pending.askedOf(session)));
}

async function scheduleOthersFromCli(passe: WaitingApi, args: string[]): Promise<number> {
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
  const results = await scheduleOthers(passe, targets, asked);
  for (const one of results) one.ok ? console.log(`passe: ${one.note}`) : console.error(`passe: ${one.why}`);
  return results.every((one) => one.ok) ? 0 : 1;
}

function everyOf(text: string): number {
  const everyMs = parseEvery(text);
  if (everyMs === undefined) throw new Error(`"${text}" is not a check cadence. Write ${everyFormats}.`);
  return everyMs;
}


function report(done: Result): number {
  if (!done.ok) throw new Error(done.why);
  console.log(`passe: ${done.note}`);
  return 0;
}

export function splitFlag(args: string[], name: string, usage: string): { rest: string[]; value?: string } {
  const rest: string[] = [];
  let value: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const token = args[i]!;
    if (token === `--${name}` || token.startsWith(`--${name}=`)) {
      const given = token === `--${name}` ? args[++i] : token.slice(`--${name}=`.length);
      if (!given?.trim() || value !== undefined) throw new Error(usage);
      value = given.trim();
    } else rest.push(token);
  }
  return value === undefined ? { rest } : { rest, value };
}

function splitMessage(args: string[], usage: string): { rest: string[]; file: string } {
  const { rest, value } = splitFlag(args, "message", usage);
  if (value === undefined) throw new Error(usage);
  return { rest, file: value };
}

export function scheduleCli(passe: WaitingApi): PluginCli {
  return {
    name: "schedule",
    summary: "end a session and start the next one when a time comes or a command exits 0",
    run: (args) => scheduleFromCli(passe, args),
  };
}
