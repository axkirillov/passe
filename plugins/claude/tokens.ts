import { readdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { addTo, noTokens, number, lines, type Tokens, type TranscriptCount } from "../../src/token-count.ts";

type ClaudeUsage = {
  input_tokens?: number;
  output_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_creation?: { ephemeral_5m_input_tokens?: number; ephemeral_1h_input_tokens?: number };
};

function claudeTokens(usage: ClaudeUsage): Tokens {
  const written = number(usage.cache_creation_input_tokens);
  const split = usage.cache_creation;
  const hour = split ? number(split.ephemeral_1h_input_tokens) : 0;
  const fiveMinutes = split ? number(split.ephemeral_5m_input_tokens) : written;
  return {
    input: number(usage.input_tokens),
    output: number(usage.output_tokens),
    cacheRead: number(usage.cache_read_input_tokens),
    cacheWrite5m: fiveMinutes + Math.max(0, written - fiveMinutes - hour),
    cacheWrite1h: hour,
  };
}

export function countClaude(text: string): TranscriptCount {
  const replies = new Map<string, { model: string; tokens: Tokens }>();
  let unnamed = 0;
  for (const line of lines(text)) {
    let entry: { message?: { id?: string; model?: string; usage?: ClaudeUsage } };
    try { entry = JSON.parse(line); } catch { continue; }
    const message = entry.message;
    if (!message?.usage || !message.model || message.model === "<synthetic>") continue;
    replies.set(message.id ?? `unnamed-${unnamed++}`, { model: message.model, tokens: claudeTokens(message.usage) });
  }
  const count: TranscriptCount = {};
  for (const reply of replies.values()) addTo((count[reply.model] ??= { tokens: noTokens() }).tokens, reply.tokens);
  return count;
}

export function subagentTranscripts(transcript: string): string[] {
  if (!transcript.endsWith(".jsonl")) return [];
  const folder = join(dirname(transcript), basename(transcript, ".jsonl"), "subagents");
  try {
    return readdirSync(folder).filter(name => name.startsWith("agent-") && name.endsWith(".jsonl")).map(name => join(folder, name)).sort();
  } catch { return []; }
}

