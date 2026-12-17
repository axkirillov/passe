import { lstatSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import { projectsDir } from "./paths.ts";

export type Turn = { start: number; end: number };

type Entry = {
  type?: string;
  cwd?: string;
  timestamp?: string;
  message?: { content?: unknown };
};

const wanted = ['"type":"assistant"', '"type":"user"', '"subtype":"turn_duration"', '"hookEvent"'];

export function turns(cwds: string[], since: number): Turn[] {
  const under = new Set(cwds);
  const marks = cwds.map((cwd) => `"cwd":"${cwd}"`);
  const out: Turn[] = [];
  const seen = new Set<string>();
  for (const key of keys()) {
    for (const file of transcripts(join(projectsDir(), key), seen, since)) {
      walk(read(file, marks, under), out);
    }
  }
  return out;
}

function keys(): string[] {
  let names: string[];
  try {
    names = readdirSync(projectsDir());
  } catch {
    return [];
  }
  return names.filter((name) => {
    try {
      return lstatSync(join(projectsDir(), name)).isDirectory();
    } catch {
      return false;
    }
  });
}

function transcripts(dir: string, seen: Set<string>, since: number): string[] {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const name of names) {
    if (!name.endsWith(".jsonl")) continue;
    if (seen.has(name)) continue;
    seen.add(name);
    if (!after(join(dir, name), since)) continue;
    out.push(join(dir, name));
    const helpers = join(dir, name.slice(0, -".jsonl".length), "subagents");
    let inside: string[];
    try {
      inside = readdirSync(helpers);
    } catch {
      continue;
    }
    for (const helper of inside) {
      if (helper.endsWith(".jsonl") && after(join(helpers, helper), since)) out.push(join(helpers, helper));
    }
  }
  return out;
}

function after(file: string, since: number): boolean {
  try {
    return statSync(file).mtimeMs >= since;
  } catch {
    return false;
  }
}

function read(file: string, marks: string[], under: Set<string>): Entry[] {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return [];
  }
  if (!marks.some((mark) => text.includes(mark))) return [];
  const out: Entry[] = [];
  for (const line of text.split("\n")) {
    if (line.length < 20) continue;
    if (!wanted.some((one) => line.includes(one))) continue;
    let entry: Entry;
    try {
      entry = JSON.parse(line) as Entry;
    } catch {
      continue;
    }
    if (typeof entry.cwd !== "string" || !under.has(entry.cwd)) continue;
    out.push(entry);
  }
  return out;
}

function at(entry: Entry): number | undefined {
  if (typeof entry.timestamp !== "string") return undefined;
  const when = Date.parse(entry.timestamp);
  return Number.isFinite(when) ? when : undefined;
}

function said(entry: Entry): string {
  const content = entry.message?.content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  for (const block of content) {
    const one = block as { type?: string; text?: string };
    if (one?.type === "text" && typeof one.text === "string") return one.text;
  }
  return "";
}

type Kind = "prompt" | "interrupt" | "answer";

function kind(entry: Entry): Kind {
  if (entry.type !== "user") return "answer";
  const content = entry.message?.content;
  if (Array.isArray(content) && content.some((block) => (block as { type?: string })?.type === "tool_result")) return "answer";
  return said(entry).trimStart().startsWith("[Request interrupted") ? "interrupt" : "prompt";
}

function walk(entries: Entry[], out: Turn[]): void {
  const stamps: { at: number; kind: Kind }[] = [];
  for (const entry of entries) {
    const when = at(entry);
    if (when !== undefined) stamps.push({ at: when, kind: kind(entry) });
  }
  stamps.sort((a, b) => a.at - b.at);
  let turn: Turn | undefined;
  const shut = () => {
    if (turn !== undefined && turn.end > turn.start) out.push(turn);
    turn = undefined;
  };
  for (const one of stamps) {
    if (one.kind === "prompt") {
      shut();
      turn = { start: one.at, end: one.at };
      continue;
    }
    if (turn === undefined) continue;
    turn.end = Math.max(turn.end, one.at);
    if (one.kind === "interrupt") shut();
  }
  shut();
}
