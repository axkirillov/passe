import { execFileSync, spawn } from "node:child_process";
import { closeSync, openSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";

import { searchPath } from "./paths.ts";
import { windowFile, sourceOwnsWindow } from "./presence.ts";
import { requestSource } from "./request-source.ts";

const beatMs = 2000;
const fresh = (mtime: number, now: number) => now - mtime < 10_000;

export type Held = "passe" | "source" | "nobody" | "unknown";

export type Move = "start" | "takeover" | null;

export function moveFor(held: Held): Move {
  if (held === "nobody") return "start";
  if (held === "source") return "takeover";
  return null;
}

export function heldBy(pid: number | null, live: boolean, cmd: string | null): Held {
  if (pid === null || !live || cmd === null) return "nobody";
  const argv = cmd.split(/\s+/);
  if (sourceOwnsWindow(argv)) return "source";
  if (argv.some((a) => a.endsWith("passe.cjs")) || argv[0]?.endsWith("/Passe.app/Contents/MacOS/Electron")) return "passe";
  return "unknown";
}

export type Look = { held: Held; why?: string };

export type Holder = { pid: number } | { why: string };

export function holderOf(file: string, readFile = (path: string) => readFileSync(path, "utf8"), mtimeOf = (path: string) => statSync(path).mtimeMs, now = Date.now(), beating = (mtime: number) => fresh(mtime, now)): Holder {
  let pid: unknown;
  try {
    pid = JSON.parse(readFile(file)).pid;
  } catch {
    return { why: `${file} cannot be read` };
  }
  if (typeof pid !== "number") return { why: `${file} names no pid` };
  if (!running(pid)) return { why: `pid ${pid} is gone` };
  let beat: number;
  try {
    beat = mtimeOf(file);
  } catch {
    return { why: `${file} vanished while it was read` };
  }
  if (!beating(beat)) return { why: `pid ${pid} has not beaten for ${Math.round((now - beat) / 1000)}s` };
  return { pid };
}

function running(pid: number): boolean {
  if (pid === process.pid) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

function commandOf(pid: number): string | null {
  try {
    return execFileSync("ps", ["-p", String(pid), "-o", "command="], { encoding: "utf8" }).trim() || null;
  } catch {
    return null;
  }
}

export function read(lookup = holderOf, command = commandOf): Look {
  const first = lookOnce(lookup, command);
  return first.held === "nobody" ? lookOnce(lookup, command) : first;
}

function lookOnce(lookup: (file: string) => Holder, command: (pid: number) => string | null): Look {
  let holder = lookup(windowFile());
  const missing = "why" in holder;
  if (missing) {
    const file = requestSource()?.presence?.file();
    if (file) holder = lookup(file);
  }
  if ("why" in holder) return { held: "nobody", why: holder.why };
  const cmd = command(holder.pid);
  if (cmd === null) return { held: "nobody", why: `ps does not know pid ${holder.pid}` };
  const held = heldBy(holder.pid, true, cmd);
  return { held: missing && held === "passe" ? "source" : held };
}

const settleMs = 15_000;
const patience = 5;
const stuckMs = 300_000;

export function moveBin(move: Exclude<Move, null>, entry = process.argv[1] ?? ""): string {
  return join(dirname(dirname(entry)), "bin", move === "start" ? "passe" : "takeover");
}

export function moveEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const { PASSE_TAKEOVER_DETACHED, ELECTRON_RUN_AS_NODE, ...rest } = env;
  return { ...rest, PATH: searchPath(env.PATH) };
}

export function windowLog(env: NodeJS.ProcessEnv): string {
  return env.PASSE_LOG || "/tmp/passe.log";
}

export function moveWindow(move: Exclude<Move, null>): void {
  const log = openSync(windowLog(process.env), "a");
  try {
    const env = moveEnv(process.env);
    const file = move === "takeover" && requestSource()?.presence?.file();
    if (file) env.PASSE_WINDOW_HOME = dirname(file);
    spawn(moveBin(move), [], { detached: true, stdio: ["ignore", log, log], env }).unref();
  } finally {
    closeSync(log);
  }
}

export function watcher(now: () => number, look: () => Look, act: (move: Exclude<Move, null>) => void, say: (line: string) => void) {
  let moved = 0;
  let futile = 0;
  let said: Held | null = null;

  return function beat(): void {
    const wait = futile >= patience ? stuckMs : settleMs;
    if (moved && now() - moved < wait) return;

    const { held, why } = look();
    if (held !== said) {
      say(why ? `the window is ${held}: ${why}` : `the window is ${held}`);
      said = held;
    }

    const move = moveFor(held);
    if (move === null) {
      futile = 0;
      moved = 0;
      return;
    }
    futile++;
    moved = now();
    say(futile >= patience ? `${move} — nothing has worked for ${futile} tries, so once every ${stuckMs / 60_000}m now` : move);
    act(move);
  };
}

export function stamp(at: Date, offsetMinutes = -at.getTimezoneOffset()): string {
  const local = new Date(at.getTime() + offsetMinutes * 60_000).toISOString().slice(0, 19);
  const sign = offsetMinutes < 0 ? "-" : "+";
  const hours = String(Math.floor(Math.abs(offsetMinutes) / 60)).padStart(2, "0");
  const minutes = String(Math.abs(offsetMinutes) % 60).padStart(2, "0");
  return `${local}${sign}${hours}:${minutes}`;
}

export function guardLine(line: string, at = new Date()): string {
  return `${stamp(at)} guard: ${line}\n`;
}

export function guard(): void {
  const beat = watcher(Date.now, read, moveWindow, (line) => process.stdout.write(guardLine(line)));
  process.stdout.write(guardLine("watching the window"));
  beat();
  setInterval(beat, beatMs);
}
