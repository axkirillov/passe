import "../../src/fixture-profiles.ts";
import assert from "node:assert/strict";
import { makerOf } from "./maker.ts";

for (const [model, provider, agent, maker] of [
  ["claude-opus-5-5", undefined, "claude", "claude"],
  ["claude-fable-5-2", undefined, "claude", "claude"],
  [undefined, undefined, "claude", "claude"],
  ["gpt-6.2-sol", "openai-codex", "pi", "openai"],
  ["gpt-6.2-astra", "openai", "pi", "openai"],
  ["o3", undefined, "pi", "openai"],
  ["claude-sonnet-5-5", "anthropic", "pi", "claude"],
  ["anthropic/claude-opus-5-5", "openrouter", "pi", "claude"],
  ["openai/gpt-6.2-sol", "openrouter", "pi", "openai"],
  ["deepseek-v4", "deepseek", "pi", undefined],
  ["gemini-3-pro", "google", "pi", "gemini"],
  ["gemini-4-neon", "google", "pi", "gemini"],
  ["google/gemini-4-neon", "openrouter", "pi", "gemini"],
  ["gemma-4-31b-it", "google", "pi", "gemini"],
  [undefined, undefined, "pi", undefined],
] as const) {
  assert.equal(makerOf(model, provider, agent), maker, `${provider}/${model} on ${agent}`);
}
console.log("ok   the maker follows the model, whichever program runs it");
