import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

import type { Chord } from "./chord.ts";
import type { Session } from "./line.ts";
import { taskHome } from "./paths.ts";
import type { AskCardButton, AskCardFace, AskCardRunResult } from "./plugins.ts";

export type AskKind = string;
export type Ask = { kind: AskKind; sessionId: string; file: string };
export type AskResult = AskCardRunResult;

const askKindPattern = /^[a-z][a-z0-9-]*$/;
const askDirPattern = /^([a-z][a-z0-9-]*)-asks$/;
const askFilePattern = /^\d{8}-\d{6}(?:\.\d+)?-(.+)\.md$/;

export function asksDir(kind: AskKind): string {
  if (!askKindPattern.test(kind)) throw new Error(`invalid ask kind "${kind}".`);
  return join(taskHome(), `${kind}-asks`);
}

export function askOf(source: string | undefined): Ask | undefined {
  if (!source) return undefined;
  const file = resolve(source);
  const parent = dirname(file);
  const kind = askDirPattern.exec(basename(parent))?.[1];
  if (!kind || parent !== resolve(asksDir(kind))) return undefined;
  const sessionId = askFilePattern.exec(basename(file))?.[1];
  return sessionId ? { kind, sessionId, file } : undefined;
}

export function writeAsk(kind: AskKind, session: Pick<Session, "sessionId" | "recordId">, message: string, now = new Date(), data?: unknown): string {
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\..*$/, "").replace("T", "-");
  const dir = asksDir(kind);
  mkdirSync(dir, { recursive: true });
  if (kind === "done" && session.recordId) data = { recordId: session.recordId };
  for (let index = 0; ; index++) {
    const file = join(dir, `${stamp}${index ? "." + index : ""}-${session.sessionId}.md`);
    try {
      writeFileSync(file, `${message.trim()}\n`, { flag: "wx" });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") continue;
      throw error;
    }
    if (data !== undefined) writeFileSync(dataFile(file), JSON.stringify(data));
    return file;
  }
}

const dataFile = (file: string) => `${file}.data.json`;
const resultFile = (file: string) => `${file}.result.json`;
const workingMark = (file: string) => `${file}.working`;
const replyFile = (file: string) => `${file}.reply`;
const declinedMark = (file: string) => `${file}.declined`;

export function readAskData(file: string): unknown {
  try {
    return JSON.parse(readFileSync(dataFile(file), "utf8"));
  } catch {
    return undefined;
  }
}

export function markWorking(file: string, pid = process.pid): void {
  writeFileSync(workingMark(file), String(pid));
}

function workingPid(file: string): number | undefined {
  try {
    const pid = Number.parseInt(readFileSync(workingMark(file), "utf8"), 10);
    return Number.isInteger(pid) ? pid : undefined;
  } catch {
    return undefined;
  }
}

export function writeResult(file: string, result: AskResult): void {
  writeFileSync(resultFile(file), JSON.stringify(result));
  rmSync(workingMark(file), { force: true });
}

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
};

const pause = (ms: number) => new Promise<void>((wake) => setTimeout(wake, ms));

export async function awaitResult(file: string, alive = isAlive, wait = () => pause(500)): Promise<AskResult | undefined> {
  for (;;) {
    const result = takeResult(file);
    if (result) return result;
    const pid = workingPid(file);
    if (pid === undefined) return takeResult(file);
    if (!alive(pid)) {
      rmSync(workingMark(file), { force: true });
      return takeResult(file) ?? { ok: false, why: "passe quit while the command ran. Check the outcome before you ask again." };
    }
    await wait();
  }
}

export function takeResult(file: string): AskResult | undefined {
  try {
    const result = JSON.parse(readFileSync(resultFile(file), "utf8"));
    rmSync(resultFile(file));
    return result;
  } catch {
    return undefined;
  }
}

export function writeReply(file: string, text: string): void {
  writeFileSync(replyFile(file), text);
}

export function takeReply(file: string): string | undefined {
  try {
    const text = readFileSync(replyFile(file), "utf8");
    rmSync(replyFile(file));
    return text;
  } catch {
    return undefined;
  }
}

const relaySendKey = "s";

function buttonKeyChar(key: string | undefined): string | undefined {
  if (!key) return undefined;
  const trimmed = key.replace(/^⌘/, "").trim().toLowerCase();
  return trimmed.length === 1 ? trimmed : undefined;
}

export function askKey(buttons: readonly AskCardButton[], press: Chord): string | "hold" | undefined {
  if (press.type !== "keyDown" || press.control || press.alt || press.shift || !press.meta) return undefined;
  const key = press.key.toLowerCase();
  if (key === relaySendKey) return "hold";
  const matched = buttons.find((button) => buttonKeyChar(button.key) === key);
  if (!matched) return undefined;
  return matched.disabled ? "hold" : matched.id;
}

const unchanged = "no changes — the human accepted the document as written";

export function markDeclined(file: string): void {
  writeFileSync(declinedMark(file), "");
}

export function takeDeclined(file: string): boolean {
  try {
    rmSync(declinedMark(file));
    return true;
  } catch {
    return false;
  }
}

export function reportAnswer(relayOut: string, wasDeclined: boolean, declinedText = "not yet"): string {
  if (!wasDeclined) return relayOut;
  return relayOut.replace(unchanged, `the user replied with "${declinedText}"`);
}

export function doneFace(): AskCardFace {
  return {
    heading: "Task done?",
    buttons: [
      { id: "done", label: "Done", key: "d", tone: "primary" },
      { id: "not-done", label: "Not yet", key: "y" },
    ],
  };
}
