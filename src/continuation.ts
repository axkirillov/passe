import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Agent } from "./line.ts";
import { taskHome } from "./paths.ts";

export type Conversation = { agent: Agent; sessionId: string };

function continuationsDir(): string {
  return join(taskHome(), "continuations");
}

export function messagePath(session: Conversation): string {
  if (!session.sessionId || session.sessionId === "." || session.sessionId === "..") throw new Error("a continuation needs a session ID.");
  return join(continuationsDir(), session.agent, encodeURIComponent(session.sessionId), "message.md");
}

function writeAtomically(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, text);
  renameSync(`${path}.tmp`, path);
}

export function saveMessage(session: Conversation, message: string): void {
  if (!message.trim()) throw new Error("the message for the next session is empty.");
  writeAtomically(messagePath(session), message);
}

export function preparedMessage(session: Conversation): string | undefined {
  try {
    const message = readFileSync(messagePath(session), "utf8");
    return message.trim() ? message : undefined;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw e;
  }
}
