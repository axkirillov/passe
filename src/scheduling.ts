import { spawn } from "node:child_process";

import type { Session } from "./line.ts";
import type { Result } from "./lifecycle.ts";
import { checked, read, scheduleOn, scheduled, unschedule, type Parked } from "./parked.ts";
import { parkCaller, unpark } from "./parking.ts";
import { outcomeOf, type Outcome } from "./relays.ts";
import { parkedPick } from "./rowmenu.ts";
import { onMachine, runWords } from "./machine.ts";
import { when } from "./wake-times.ts";

export function scheduleCaller(session: Session, command: string, waitingOn: string, note: string, everyMs?: number): Result {
  if (!command.trim()) return { ok: false, why: "give the shell command that exits 0 once the work can go on." };
  if (!waitingOn.trim()) return { ok: false, why: "give --waiting-on: what the session waits for, in plain words, as the line shows it." };
  return parkCaller(session, note, { command, waitingOn: waitingOn.trim(), ...(everyMs === undefined ? {} : { everyMs }) });
}

export type Run = (command: string, cwd: string, timeoutMs: number) => Promise<boolean>;

export function runCondition(command: string, cwd: string, timeoutMs: number): Promise<boolean> {
  return new Promise((done) => {
    let child;
    const [file, args, at] = conditionArgv(command, cwd);
    try { child = spawn(file, args, { cwd: at, stdio: "ignore", detached: true }); }
    catch { return done(false); }
    const timer = setTimeout(() => {
      try { process.kill(-child.pid!, "SIGKILL"); } catch {}
      done(false);
    }, timeoutMs);
    child.on("error", () => { clearTimeout(timer); done(false); });
    child.on("exit", (code) => { clearTimeout(timer); done(code === 0); });
  });
}

export function conditionArgv(command: string, cwd: string): [string, string[], string | undefined] {
  const at = onMachine(cwd);
  if (!at) return ["zsh", ["-c", command], cwd];
  const [file, ...args] = runWords(at.machine, ["zsh", "-c", command], { cwd: at.inside });
  return [file, args, undefined];
}

export type Checking = { now: number; everyMs: number; timeoutMs: number; run?: Run; answer?: (round: string) => Outcome; busy?: Set<string>; records?: Parked[] };

export async function checkSchedules({ now, everyMs, timeoutMs, run = runCondition, answer = outcomeOf, busy = new Set(), records = scheduled() }: Checking): Promise<Parked[]> {
  const due = records.filter((one) => one.wake && one.readyAt === undefined && !busy.has(one.key) && dueToCheck(one, now, everyMs));
  const results = await Promise.all(due.map(async (one) => {
    busy.add(one.key);
    try {
      const wake = one.wake!;
      if ("relay" in wake) {
        const outcome = answer(wake.relay).kind;
        if (outcome === "closed") { unschedule(one.key); return undefined; }
        return checked(one.key, Date.now(), outcome === "answered");
      }
      const ready = "command" in wake ? await run(wake.command, one.cwd, timeoutMs) : now >= wake.at;
      return checked(one.key, Date.now(), ready);
    } finally { busy.delete(one.key); }
  }));
  return results.filter((one): one is Parked => one?.readyAt !== undefined);
}

function dueToCheck(one: Parked, now: number, everyMs: number): boolean {
  if ("relay" in one.wake!) return true;
  if (!("command" in one.wake!)) return now >= one.wake!.at;
  return one.checkedAt === undefined || now - one.checkedAt >= (one.wake!.everyMs ?? everyMs);
}

export function ready(records = scheduled()): Parked[] {
  return records.filter((one) => one.readyAt !== undefined).sort((a, b) => a.readyAt! - b.readyAt!);
}

export function snooze(key: string, at: number): Result {
  const record = read(key);
  if (!record?.wake) return { ok: false, why: "that session is not scheduled any more." };
  scheduleOn(key, { at });
  return { ok: true, note: `${record.worktree} is snoozed until ${when(at)}.` };
}

export async function wake(record: Parked, launch?: Parameters<typeof unpark>[2]): Promise<Result> {
  return unpark(record, parkedPick(record), launch);
}
