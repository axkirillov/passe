import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { readSlackConversation, slackMessagesIn } from "./inbox-item.ts";
import { idOf } from "./log.ts";
import { artifactsDir, roundDir, taskHome } from "./paths.ts";

export function transcriptChain(transcript: string): string[] {
  const prior: string[] = [];
  for (const line of lines(transcript)) {
    let entry: { type?: string; message?: { role?: string; content?: unknown } };
    try { entry = JSON.parse(line); } catch { continue; }
    if (!entry || entry.message?.role !== "user" || (entry.type !== "user" && entry.type !== "message")) continue;
    const content = entry.message.content;
    const text = typeof content === "string" ? content : Array.isArray(content)
      ? content.filter((b) => b?.type === "text" && typeof b.text === "string").map((b) => b.text).join(" ") : "";
    const list = text.match(/Prior (?:sessions )?transcript list \(oldest→newest\): ("(?:\\.|[^"\\])*")/)?.[1];
    if (list) {
      const paths: unknown = JSON.parse(readFileSync(JSON.parse(list), "utf8"));
      if (!Array.isArray(paths) || !paths.every((path) => typeof path === "string" && path.startsWith("/") && path.endsWith(".jsonl"))) {
        throw new Error("the prior transcript list must contain absolute transcript paths.");
      }
      return [...new Set(paths.filter((path) => path !== transcript)), transcript];
    }
    const named = text.match(/Prior transcripts[^:]*:\s*([\s\S]*?)(?=\. (?:Continue|The session|Start)|$)/)?.[1];
    for (const item of named?.split(";") ?? []) {
      const path = item.trim().replace(/\.$/, "");
      if (path.startsWith("/") && path.endsWith(".jsonl") && path !== transcript && !prior.includes(path)) prior.push(path);
    }
    if (prior.length === 0) {
      for (const match of text.matchAll(/[\w./~-]+\.jsonl/g)) {
        if (match[0] !== transcript && !prior.includes(match[0])) prior.push(match[0]);
      }
    }
    break;
  }
  return [...prior, transcript];
}

export function transcriptList(transcript: string): string {
  const chain = transcriptChain(transcript);
  const directory = join(taskHome(), "handoff-context");
  mkdirSync(directory, { recursive: true });
  const path = join(mkdtempSync(join(directory, "handoff-")), "transcripts.json");
  writeFileSync(path, JSON.stringify(chain, null, 2) + "\n");
  return path;
}

export function handoffPrompt(log: string | undefined, list: string, task?: string, prepared?: string, said?: string, unread?: string): string {
  return [
    "passe handoff.",
    ...(task ? [`Read ${task} first; it is the original task.`] : []),
    ...(task && linksSlack(task) ? [readSlackConversation] : []),
    ...logLines(log),
    ...doneLines(log),
    `Prior sessions transcript list (oldest→newest): ${JSON.stringify(list)}.`,
    ...(said ? [said] : []),
  ].join(" ")
    + (prepared === undefined ? "" : `\n\nMessage from the previous session (for context):\n${prepared}`)
    + (unread === undefined ? "" : `\n\n${unread}`);
}

function linksSlack(task: string): boolean {
  try { return slackMessagesIn(readFileSync(task, "utf8")).length > 0; }
  catch { return false; }
}

export function logLines(log: string | undefined): string[] {
  if (!log) return [];
  const id = idOf(log);
  return [
    `Your log is ${log}. Read it and keep it current.`,
    ...(id ? [`Files you make that the log points to, or that a later session needs, go in ${artifactsDir(id)}.`] : []),
  ];
}

export const doneLine = "When the task is finished, write why it is done into a markdown file and run `passe task done --message <file.md>` in the background.";

export function doneLines(log: string | undefined): string[] {
  const id = log ? idOf(log) : null;
  return id && existsSync(join(roundDir(id), "workflow-state.json")) ? [] : [doneLine];
}

function* lines(path: string): Generator<string> {
  let fd: number;
  try { fd = openSync(path, "r"); } catch { return; }
  try {
    const bytes = Buffer.alloc(262_144);
    const decoder = new StringDecoder("utf8");
    const size = statSync(path).size;
    let pending = "";
    for (let offset = 0; offset < size;) {
      const read = readSync(fd, bytes, 0, Math.min(bytes.length, size - offset), offset);
      if (!read) break;
      offset += read;
      const parts = (pending + decoder.write(bytes.subarray(0, read))).split("\n");
      pending = parts.pop()!;
      yield* parts;
    }
    yield pending + decoder.end();
  } finally { closeSync(fd); }
}
