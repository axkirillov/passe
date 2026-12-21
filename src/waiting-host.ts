import { spawn } from "node:child_process";

import { bodyOf } from "./front-matter.ts";
import { validHarnessId } from "./harness-models.ts";
import { scan, type Line, type Session } from "./line.ts";
import { onMachine, runWords } from "./machine.ts";
import { parkingSources, pasteInto, pick } from "./park-cli.ts";
import { checked, keyOf, noteText, read, sameOwner, scheduleOn, scheduled, unschedule, type Parked } from "./parked.ts";
import { askThisToStop, askToStop, parkCaller } from "./parking.ts";
import type { ParkingLookup } from "./parking-target.ts";
import { taskHome } from "./paths.ts";
import { outcomeOf } from "./relays.ts";
import type { SendLater as CoreSendLater } from "./send.ts";
import { caller, readMessage } from "./session-cli.ts";
import { readStateText } from "./state-file.ts";
import type { SendLater, WaitingApi, WaitingSession, WaitTarget } from "./waiting-api.ts";
import { waitingSettings } from "./waiting-settings.ts";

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

export function findIn(line: () => Line): WaitingApi["find"] {
  return async (names) => {
    const seen = line();
    const rows = [
      ...parkingSources(seen.sessions).map((session) => ({ cwd: session.cwd, worktree: session.worktree, repo: session.repo, target: { kind: "running", session } as WaitTarget })),
      ...[...seen.parked, ...seen.scheduled].map((row) => ({ cwd: row.cwd, worktree: row.worktree, repo: row.repo, target: { kind: "pending", start: row } as WaitTarget })),
    ];
    return names.map((name) => pick(rows, name, "running, parked or scheduled", "passe sessions").target);
  };
}

function taskTitle(path: string): string | undefined {
  try { return bodyOf(readStateText(path)).trimStart().split(/\r?\n/, 1)[0]?.replace(/^#+\s+/, "").slice(0, 240); }
  catch { return undefined; }
}

const core = (session: WaitingSession) => session as Session;

function askedOf(session: WaitingSession): Parked | undefined {
  const pending = read(keyOf(session.cwd));
  return pending && pending.parkedAt === undefined && sameOwner(pending, core(session)) ? pending : undefined;
}
const coreSend = (send: SendLater): CoreSendLater => send as CoreSendLater;

export function waitingSend(send: CoreSendLater): SendLater {
  return send as SendLater;
}

export function waitingApi(overrides: Partial<WaitingApi> = {}): WaitingApi {
  return {
    taskHome: taskHome(),
    settings: () => {
      const { everySeconds, timeoutSeconds } = waitingSettings();
      return { everySeconds, timeoutSeconds };
    },
    pending: {
      read,
      askedOf,
      waiting: scheduled,
      setWake: (key, wake) => wake && typeof wake === "object" && !Array.isArray(wake) ? scheduleOn(key, wake as Record<string, unknown>) : undefined,
      clearWake: unschedule,
      checked,
      note: noteText,
    },
    taskTitle,
    isHarness: validHarnessId,
    relayOutcome: outcomeOf,
    run: runCondition,
    askToStop: (session, stop, send, lookup) => askToStop(core(session), stop, coreSend(send), lookup as ParkingLookup | undefined),
    askThisToStop: (session, stop, send) => askThisToStop(core(session), stop, coreSend(send)),
    endCaller: (session, note, wake) => parkCaller(core(session), note, wake && typeof wake === "object" && !Array.isArray(wake) ? wake as Record<string, unknown> : undefined),
    caller,
    find: findIn(() => scan()),
    send: pasteInto as SendLater,
    readMessage,
    ...overrides,
  };
}
