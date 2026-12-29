import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";

import { heldByRequest } from "./border.ts";
import type { Line, Session } from "./line.ts";
import type { Result } from "./lifecycle.ts";
import { parkingSources, pick } from "./park-cli.ts";
import { pasteLater, receipt, sizeOf, stillWorking, type Sent } from "./send.ts";

export const sendUsage = "usage: passe send <worktree> --message <file.md | text> — deliver the file's text, or the text itself, to that running session as its next turn";

export type SendArguments = { target: string; message: string };

export function parseSend(args: readonly string[]): SendArguments {
  const { target, message } = parseTarget(args, sendUsage);
  if (message === undefined) throw new Error(sendUsage);
  return { target, message };
}

export function parseTarget(args: readonly string[], usage: string): { target: string; message?: string } {
  let target: string | undefined;
  let message: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const token = args[i]!;
    if (token === "--message" || token.startsWith("--message=")) {
      const value = token === "--message" ? args[++i] : token.slice("--message=".length);
      if (value === undefined || message !== undefined) throw new Error(usage);
      message = value;
    } else if (token.startsWith("-") || target !== undefined) throw new Error(usage);
    else target = token;
  }
  if (target === undefined) throw new Error(usage);
  if (message === undefined) return { target };
  const text = messageText(message);
  if (!text.trim()) throw new Error(`the message is empty; nothing was sent to ${target}.`);
  return { target, message: text };
}

export function messageText(value: string): string {
  const path = resolve(value);
  return existsSync(path) && statSync(path).isFile() ? readFileSync(path, "utf8") : value;
}

export function framed(text: string, from: Session | undefined): string {
  if (!from) return text;
  return `Message from the session in ${senderName(from)}, sent with passe send. That session wrote it; the user did not type it.\n\n${text}`;
}

export function senderName(from: Session): string {
  return from.repo ? `${from.repo}/${from.worktree}` : from.worktree;
}

export type Transport = {
  paste(address: string, text: string): Promise<Sent>;
  transcript(session: Session): string | undefined;
  landed(file: string, from: number, text: string, busy: () => boolean): Promise<boolean>;
  fresh(session: Session): Session | undefined;
};

export async function sendTo(target: string, text: string, line: Line, io: Transport): Promise<Result> {
  const stopped = [...line.parked, ...line.scheduled].filter((row) => matches(row, target));
  const running = parkingSources(line.sessions).filter((row) => matches(row, target));
  if (!running.length && stopped.length === 1) {
    const row = stopped[0]!;
    const how = line.parked.includes(row) ? "parked" : "scheduled";
    return { ok: false, why: `${row.worktree} is ${how}, not running; nothing was sent. passe unpark ${row.worktree} --message <file.md | text> wakes it with the message.` };
  }
  const session = pick(running, target, "running", "passe sessions");
  const busyWith = session.archiving ? "being archived" : session.parking ? "being parked" : session.scheduling ? "being scheduled" : session.closing ? "closing" : session.handingOff ? "handing off" : session.moving ? "moving" : session.restarting ? "restarting" : undefined;
  if (busyWith) return { ok: false, why: `${session.worktree} is ${busyWith}; nothing was sent.` };
  if (!session.address) return { ok: false, why: `${session.worktree} has no pane to send to; nothing was sent.` };
  if (heldByRequest(session)) return { ok: false, why: `${session.worktree} has an unanswered request; answer it first. Nothing was sent.` };
  const transcript = io.transcript(session);
  const from = transcript ? sizeOf(transcript) : 0;
  const working = stillWorking(session);
  const sent = await io.paste(session.address, text);
  if (!sent.ok) return { ok: false, why: `${session.worktree} did not take the message: ${sent.why}` };
  if (working) return { ok: true, note: `sent to ${session.worktree}; it is busy and reads the message after its current turn.` };
  if (!transcript) return { ok: true, note: `sent to ${session.worktree}; there is no transcript to confirm it arrived.` };
  const busy = () => stillWorking(io.fresh(session));
  if (await io.landed(transcript, from, text, busy)) return { ok: true, note: `delivered to ${session.worktree}.` };
  return { ok: false, why: `pasted into ${session.worktree}, but it did not show up in the transcript; go to the session to see whether it is waiting in the input box.` };
}

function matches(row: { cwd: string; worktree: string; repo?: string }, target: string): boolean {
  return row.cwd === resolve(target) || row.worktree === target || (!!row.repo && `${row.repo}/${row.worktree}` === target);
}

export const liveTransport = (scan: () => Line, transcriptOf: (session: Session) => string): Transport => ({
  paste: pasteLater,
  transcript(session) {
    try { return transcriptOf(session); } catch { return undefined; }
  },
  landed: (file, from, text, busy) => receipt({ file, from, text }, busy),
  fresh: (session) => scan().sessions.find((one) => one.sessionId === session.sessionId),
});
