import { harnesses, byFile, savedHarness } from "./harness-plugins.ts";
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";

import { taskHome } from "./paths.ts";
import { priceOf, type Prices } from "./prices.ts";

export type Tokens = { input: number; output: number; cacheRead: number; cacheWrite5m: number; cacheWrite1h: number };
export type ModelCount = { tokens: Tokens; recordedCost?: number };
export type TranscriptCount = Record<string, ModelCount>;
export type UsagePart = { agent: string; model: string; effort?: string; tokens: Tokens; cost?: number };
export type TaskTokens = { parts: UsagePart[]; total: Tokens; cost: number; unpriced: string[] };
export type Counted = { agent: string; transcripts: string[]; effort?: string };

type CacheEntry = { size: number; mtimeMs: number; models: TranscriptCount };
type CacheFile = { version: 1; files: Record<string, CacheEntry> };

export function noTokens(): Tokens {
  return { input: 0, output: 0, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 };
}

export function sumOf(tokens: Tokens): number {
  return tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite5m + tokens.cacheWrite1h;
}

export function addTo(into: Tokens, more: Tokens): Tokens {
  into.input += more.input;
  into.output += more.output;
  into.cacheRead += more.cacheRead;
  into.cacheWrite5m += more.cacheWrite5m;
  into.cacheWrite1h += more.cacheWrite1h;
  return into;
}

export function tokenCacheFile(): string {
  return join(taskHome(), "token-cache.json");
}

const perMillion = 1_000_000;

export function costOf(tokens: Tokens, price: Prices[string]): number {
  return (tokens.input * price.input + tokens.output * price.output + tokens.cacheRead * price.cacheRead +
    tokens.cacheWrite5m * price.cacheWrite5m + tokens.cacheWrite1h * price.cacheWrite1h) / perMillion;
}

export function number(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

export function lines(text: string): string[] {
  return text.split("\n").filter(line => line.includes('"usage"'));
}

export function countJournal(text: string): TranscriptCount {
  const count: TranscriptCount = {};
  for (const line of lines(text)) {
    let entry: { type?: string; message?: { role?: string; model?: string; usage?: { input?: number; output?: number; cacheRead?: number; cacheWrite?: number; cost?: { total?: number } } } };
    try { entry = JSON.parse(line); } catch { continue; }
    const message = entry.message;
    if (entry.type !== "message" || message?.role !== "assistant" || !message.usage || !message.model) continue;
    const usage = message.usage;
    const model = (count[message.model] ??= { tokens: noTokens(), recordedCost: 0 });
    addTo(model.tokens, { input: number(usage.input), output: number(usage.output), cacheRead: number(usage.cacheRead), cacheWrite5m: number(usage.cacheWrite), cacheWrite1h: 0 });
    model.recordedCost = (model.recordedCost ?? 0) + number(usage.cost?.total);
  }
  return count;
}

export function tokenCounter(file = tokenCacheFile()) {
  let cache: CacheFile | undefined;
  let dirty = false;

  function loaded(): CacheFile {
    if (cache) return cache;
    try {
      const read = JSON.parse(readFileSync(file, "utf8")) as CacheFile;
      cache = read?.version === 1 && read.files && typeof read.files === "object" ? read : { version: 1, files: {} };
    } catch { cache = { version: 1, files: {} }; }
    return cache;
  }

  function transcript(path: string, agent: string): TranscriptCount {
    const files = loaded().files;
    const known = files[path];
    let stat;
    try { stat = statSync(path); } catch { return known?.models ?? {}; }
    if (known && known.size === stat.size && known.mtimeMs === stat.mtimeMs) return known.models;
    let text: string;
    try { text = readFileSync(path, "utf8"); } catch { return known?.models ?? {}; }
    let owner = agent;
    try { if (byFile(agent)) owner = savedHarness(agent, path); } catch { return known?.models ?? {}; }
    const plugin = harnesses().get(owner);
    if (!plugin) return known?.models ?? {};
    const models = plugin.count?.(text) ?? countJournal(text);
    files[path] = { size: stat.size, mtimeMs: stat.mtimeMs, models };
    dirty = true;
    return models;
  }

  function session(counted: Counted): TranscriptCount {
    const all: TranscriptCount = {};
    const additional = harnesses().get(counted.agent)?.additionalTranscripts;
    const paths = additional ? counted.transcripts.flatMap(path => [path, ...additional(path)]) : counted.transcripts;
    for (const path of [...new Set(paths)]) {
      for (const [model, count] of Object.entries(transcript(path, counted.agent))) {
        const into = (all[model] ??= { tokens: noTokens() });
        addTo(into.tokens, count.tokens);
        if (count.recordedCost !== undefined) into.recordedCost = (into.recordedCost ?? 0) + count.recordedCost;
      }
    }
    return all;
  }

  function save(): void {
    if (!dirty || !cache) return;
    try {
      mkdirSync(dirname(file), { recursive: true });
      const temporary = join(dirname(file), `.${randomUUID()}.tmp`);
      writeFileSync(temporary, JSON.stringify(cache));
      renameSync(temporary, file);
      dirty = false;
    } catch {}
  }

  return { transcript, session, save };
}

export type TokenCounter = ReturnType<typeof tokenCounter>;

export function taskTokens(sessions: Counted[], prices: Prices, counter: TokenCounter): TaskTokens {
  const parts: UsagePart[] = [];
  for (const one of sessions) {
    for (const [model, count] of Object.entries(counter.session(one))) {
      let part = parts.find(part => part.agent === one.agent && part.model === model && part.effort === one.effort);
      if (!part) {
        part = { agent: one.agent, model, ...(one.effort ? { effort: one.effort } : {}), tokens: noTokens(), cost: 0 };
        parts.push(part);
      }
      addTo(part.tokens, count.tokens);
      const price = priceOf(prices, model);
      const cost = count.recordedCost ?? (price ? costOf(count.tokens, price) : undefined);
      part.cost = cost === undefined || part.cost === undefined ? undefined : part.cost + cost;
    }
  }
  parts.sort((a, b) => sumOf(b.tokens) - sumOf(a.tokens));
  const total = parts.reduce((sum, part) => addTo(sum, part.tokens), noTokens());
  const cost = parts.reduce((sum, part) => sum + (part.cost ?? 0), 0);
  const unpriced = [...new Set(parts.filter(part => part.cost === undefined).map(part => part.model))];
  return { parts, total, cost, unpriced };
}
