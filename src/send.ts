import { closeSync, fstatSync, mkdtempSync, openSync, readSync, rmSync, statSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import type { Session } from "./line.ts";
import { backendOf } from "./multiplexer.ts";
import { adapterFor } from "./multiplexer-plugins.ts";
import type { Paste, Sent } from "./plugin-api.ts";

export type { Sent };

export type SendLater = (session: Session, text: string) => Promise<Sent>;

function pasting(address: string, file: string, text: string): Paste {
  const adapter = adapterFor(backendOf(address));
  if (adapter.kind === "run") throw new Error("Sending to a hosted run requires an asynchronous message.");
  return adapter.paste(address, file, text);
}

function unwritten(e: unknown): Sent {
  return { ok: false, why: `the message could not be written: ${e instanceof Error ? e.message : String(e)}` };
}

function refused(e: unknown, address: string): Sent {
  const why = String((e as { stderr?: Buffer | string }).stderr ?? "").trim().split("\n")[0];
  return { ok: false, why: why || (e instanceof Error ? e.message : `${address} would not take the message.`) };
}

export function paste(address: string, text: string): Sent {
  let file: string;
  try {
    file = join(mkdtempSync(join(tmpdir(), "passe-send-")), "message");
    writeFileSync(file, text);
  } catch (e) {
    return unwritten(e);
  }
  try {
    const { steps, run } = pasting(address, file, text);
    for (const step of steps) run(step);
    return { ok: true };
  } catch (e) {
    return refused(e, address);
  } finally {
    rmSync(dirname(file), { recursive: true, force: true });
  }
}

export async function pasteLater(address: string, text: string): Promise<Sent> {
  try {
    const adapter = adapterFor(backendOf(address));
    if (adapter.kind === "run") return adapter.sendMessage ? await adapter.sendMessage(address, text) : { ok: false, why: "This run adapter does not support messages. Update its multiplexer plugin." };
  } catch (error) { return refused(error, address); }
  let file: string;
  try {
    file = join(await mkdtemp(join(tmpdir(), "passe-send-")), "message");
    await writeFile(file, text);
  } catch (e) {
    return unwritten(e);
  }
  try {
    const { steps, runLater } = pasting(address, file, text);
    for (const step of steps) await runLater(step);
    return { ok: true };
  } catch (e) {
    return refused(e, address);
  } finally {
    await rm(dirname(file), { recursive: true, force: true });
  }
}

export function sizeOf(file: string): number {
  try {
    return statSync(file).size;
  } catch {
    return 0;
  }
}

export function receiptMark(text: string): string {
  const line = text.split("\n").map((one) => one.trim()).find(Boolean) ?? "";
  return JSON.stringify(line.slice(0, 80)).slice(1, -1);
}

export function landed(file: string, from: number, text: string): boolean {
  try {
    const fd = openSync(file, "r");
    try {
      const size = fstatSync(fd).size;
      if (size <= from) return false;
      const bytes = Buffer.alloc(size - from);
      const count = readSync(fd, bytes, 0, bytes.length, from);
      return bytes.subarray(0, count).toString("utf8").includes(receiptMark(text));
    } finally {
      closeSync(fd);
    }
  } catch {
    return false;
  }
}

export function stillWorking(session: Session | undefined): boolean {
  return session?.status === "busy" || session?.status === "shell";
}

export function leftTheLine(sessions: readonly Session[] | undefined, sessionId: string, ending = false): boolean {
  if (!sessions) return false;
  const row = sessions.find((one) => one.sessionId === sessionId);
  return !row || !!(row.handingOff || row.moving || row.restarting || (!ending && (row.closing || row.archiving)) || row.parking);
}

export type Receipt = { file: string | (() => string | undefined); from: number; text: string };

export function rowNow(sessions: readonly Session[] | undefined, sent: Session): Session | undefined {
  return sessions?.find((one) => one.sessionId === sent.sessionId)
    ?? sessions?.find((one) => !!sent.address && one.address === sent.address && one.pid === sent.pid);
}

export type Waiting = { quietMs: number; everMs: number; stepMs: number };

export const receiptWaits: Waiting = { quietMs: 15_000, everMs: 600_000, stepMs: 500 };

export async function receipt(sent: Receipt, busy: () => boolean, waits = receiptWaits): Promise<boolean> {
  const start = Date.now();
  let quietSince = start;
  let file: string | undefined;
  const arrived = () => {
    file ??= typeof sent.file === "string" ? sent.file : sent.file();
    return file !== undefined && landed(file, sent.from, sent.text);
  };
  while (Date.now() - start < waits.everMs) {
    if (arrived()) return true;
    if (busy()) quietSince = Date.now();
    else if (Date.now() - quietSince >= waits.quietMs) return false;
    await new Promise((done) => setTimeout(done, waits.stepMs));
  }
  return arrived();
}
