import type { Step, Tail } from "passe/plugin-api";
import { host } from "./host.ts";
import { closeSync, openSync, readSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";

import { projectsDir } from "./paths.ts";


export function transcriptFile(sessionId: string, cwd: string): string {
  return join(projectsDir(), physicalPath(cwd).replace(/[^A-Za-z0-9-]/g, "-"), `${sessionId}.jsonl`);
}

function physicalPath(cwd: string): string {
  if (host.onMachine(cwd)) return host.insidePath(cwd);
  try { return realpathSync(cwd); } catch { return cwd; }
}

const minute = 60_000;

const depth = 5;

const windows = [128 << 10, 1 << 20, 8 << 20];

const kept_ = 200;
const tails = new Map<string, { size: number; mtimeMs: number; read: Tail }>();

export function tail(file: string, cwd: string): Tail {
  let fd: number;
  let end: number;
  let mtimeMs: number;
  try {
    const stat = statSync(file);
    end = stat.size;
    mtimeMs = stat.mtimeMs;
  } catch {
    return { steps: [] };
  }

  const had = tails.get(file);
  if (had && had.size === end && had.mtimeMs === mtimeMs) return had.read;

  try {
    fd = openSync(file, "r");
  } catch {
    return { steps: [] };
  }

  const remember = (read: Tail): Tail => {
    if (tails.size >= kept_) tails.clear();
    tails.set(file, { size: end, mtimeMs, read });
    return read;
  };

  try {
    let found: Tail = { steps: [] };
    for (const window of windows) {
      const offset = end > window ? end - window : 0;
      const length = end - offset;
      const buffer = Buffer.allocUnsafe(length);
      let read: number;
      try {
        read = readSync(fd, buffer, 0, length, offset);
      } catch {
        return remember(found);
      }
      const got = readTail(buffer.subarray(0, read).toString("utf8"), offset > 0, cwd);
      found = got.tail;
      if (found.lastWords && got.settled) return remember(found);
      if (offset === 0) break;
    }
    return remember(found);
  } finally {
    try {
      closeSync(fd);
    } catch {}
  }
}

type Read = { tail: Tail; settled: boolean };

type Block = {
  type?: string;
  text?: string;
  name?: string;
  id?: string;
  tool_use_id?: string;
  input?: Record<string, unknown>;
};
type Usage = {
  input_tokens?: number;
  output_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation?: { ephemeral_5m_input_tokens?: number; ephemeral_1h_input_tokens?: number };
};
type Entry = {
  type?: string;
  timestamp?: string;
  isCompactSummary?: boolean;
  effort?: string;
  message?: { content?: Block[]; usage?: Usage; model?: string };
};

function fullness(usage: Usage | undefined): number | undefined {
  if (!usage || typeof usage.input_tokens !== "number") return undefined;
  const total =
    usage.input_tokens +
    (usage.cache_creation_input_tokens ?? 0) +
    (usage.cache_read_input_tokens ?? 0);
  return total > 0 ? total : undefined;
}

function cacheLifeOf(usage: Usage | undefined): number | undefined {
  const written = usage?.cache_creation;
  if (!written) return undefined;
  if ((written.ephemeral_1h_input_tokens ?? 0) > 0) return 60 * minute;
  if ((written.ephemeral_5m_input_tokens ?? 0) > 0) return 5 * minute;
  return undefined;
}

function readTail(chunk: string, partialFirstLine: boolean, cwd: string): Read {
  const lines = chunk.split("\n").filter((l) => l.length > 0);
  if (partialFirstLine) lines.shift();

  let lastWords: string | undefined;
  let spokeAt: number | undefined;
  const steps: Step[] = [];
  const answered = new Set<string>();
  let newest = true;
  let context: number | undefined;
  let model: string | undefined;
  let effort: string | undefined;
  let cacheLifeMs: number | undefined;
  let compacted = false;

  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    const answers = line.includes('"tool_result"');
    if (context === undefined && !compacted && line.includes('"isCompactSummary"')) {
      try {
        if ((JSON.parse(line) as Entry).isCompactSummary === true) compacted = true;
      } catch {}
    }
    if (!answers && !line.includes('"type":"assistant"')) continue;
    let entry: Entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (spokeAt === undefined && entry.type === "assistant") spokeAt = host.when(entry.timestamp);
    if (context === undefined && !compacted && entry.type === "assistant") {
      context = fullness(entry.message?.usage);
    }
    if (model === undefined && entry.type === "assistant" && typeof entry.message?.model === "string") {
      model = entry.message.model;
    }
    if (effort === undefined && entry.type === "assistant" && typeof entry.effort === "string") {
      effort = entry.effort;
    }
    if (cacheLifeMs === undefined && entry.type === "assistant") cacheLifeMs = cacheLifeOf(entry.message?.usage);

    const content = entry.message?.content;
    if (!Array.isArray(content)) continue;

    if (entry.type !== "assistant") {
      for (const block of content) {
        if (block.type === "tool_result" && typeof block.tool_use_id === "string") {
          answered.add(block.tool_use_id);
        }
      }
      continue;
    }

    if (lastWords === undefined) {
      const text = content
        .filter((block) => block.type === "text" && typeof block.text === "string")
        .map((block) => block.text as string)
        .join("\n")
        .trim();
      if (text) lastWords = host.condense(text);
    }

    if (steps.length < depth) {
      const at = host.when(entry.timestamp);
      let called = false;
      for (let j = content.length - 1; j >= 0; j--) {
        const block = content[j];
        if (block.type !== "tool_use" || typeof block.name !== "string") continue;
        called = true;
        if (steps.length >= depth) continue;
        const id = typeof block.id === "string" ? block.id : "";
        steps.push({
          label: host.labelOf(block.name, block.input ?? {}, cwd),
          at,
          running: newest && !answered.has(id),
        });
      }
      if (called) newest = false;
    }

    if (lastWords !== undefined && steps.length >= depth && context !== undefined) break;
  }
  return { tail: { lastWords, spokeAt, steps, context, model, effort, ...(cacheLifeMs === undefined ? {} : { cacheLifeMs }) }, settled: context !== undefined || compacted };
}

export function typed(content: unknown): string | undefined {
  let text: string | undefined;
  if (typeof content === "string") text = content;
  else if (Array.isArray(content)) {
    const parts = content
      .filter((b): b is { text: string } => !!b && (b as { type?: string }).type === "text" && typeof (b as { text?: unknown }).text === "string")
      .map((b) => b.text);
    text = parts.join("\n");
  }
  if (text === undefined) return undefined;
  const said = text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "").trim();
  const command = /<command-name>([^<]+)<\/command-name>/.exec(said);
  if (command) return command[1].trim();
  return said.length > 0 && !said.startsWith("<") ? said : undefined;
}


export type Turn = {
  who: "you" | "it" | "did";
  text: string;
  at?: number;
};

export type Conversation = {
  turns: Turn[];
  more: number;
};

const kept = 2000;

const whole = 32 << 20;

export function read(file: string, cwd: string): Conversation {
  let size: number;
  let fd: number;
  try {
    size = statSync(file).size;
    fd = openSync(file, "r");
  } catch {
    return { turns: [], more: 0 };
  }
  let chunk: string;
  try {
    const length = Math.min(size, whole);
    const buffer = Buffer.allocUnsafe(length);
    const got = readSync(fd, buffer, 0, length, 0);
    chunk = buffer.subarray(0, got).toString("utf8");
  } catch {
    return { turns: [], more: 0 };
  } finally {
    try {
      closeSync(fd);
    } catch {}
  }
  return readWhole(chunk, size > whole, cwd);
}

function readWhole(chunk: string, partialLastLine: boolean, cwd: string): Conversation {
  const lines = chunk.split("\n").filter((l) => l.length > 0);
  if (partialLastLine) lines.pop();

  const turns: Turn[] = [];
  for (const line of lines) {
    if (line.includes('"type":"attachment"')) continue;
    if (!line.includes('"type":"user"') && !line.includes('"type":"assistant"')) continue;
    let entry: Whole;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (entry.isSidechain) continue;
    const at = host.when(entry.timestamp);

    if (entry.type === "user") {
      const said = typed(entry.message?.content);
      if (said) turns.push({ who: "you", text: paragraph(said), at });
      continue;
    }
    if (entry.type !== "assistant") continue;
    const content = entry.message?.content;
    if (!Array.isArray(content)) continue;
    for (const block of content) {
      if (block.type === "text" && typeof block.text === "string" && block.text.trim()) {
        turns.push({ who: "it", text: paragraph(block.text), at });
      } else if (block.type === "tool_use" && typeof block.name === "string") {
        turns.push({ who: "did", text: host.labelOf(block.name, block.input ?? {}, cwd), at });
      }
    }
  }

  const more = Math.max(0, turns.length - kept);
  return { turns: more > 0 ? turns.slice(-kept) : turns, more };
}

type Whole = {
  type?: string;
  timestamp?: string;
  isSidechain?: boolean;
  message?: { content?: unknown };
};

function paragraph(text: string): string {
  const said = text.replace(/\n{3,}/g, "\n\n").trim();
  return said.length > 4000 ? said.slice(0, 4000) + "…" : said;
}
