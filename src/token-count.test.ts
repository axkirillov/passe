import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import "./fixture-harness-host.ts";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "passe-tokens-"));
process.env.RELAY_QUEUE_DIR = join(home, "relay", "queue");
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi");

const { countClaude, subagentTranscripts } = await import("../plugins/claude/tokens.ts");
const { countJournal: countPi, taskTokens, tokenCounter, costOf } = await import("./token-count.ts");
const defaultPrices = { "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite5m: 5, cacheWrite1h: 8 } };

let fails = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${name}`);
  fails++;
  console.log(`FAIL ${name}\n     got  ${g}\n     want ${w}`);
}

const reply = (id: string, model: string, usage: object) => JSON.stringify({ type: "assistant", message: { id, model, usage } });
const claude = [
  reply("a", "claude-opus-5-5", { input_tokens: 2, output_tokens: 10, cache_read_input_tokens: 100, cache_creation_input_tokens: 50, cache_creation: { ephemeral_1h_input_tokens: 40, ephemeral_5m_input_tokens: 10 } }),
  reply("a", "claude-opus-5-5", { input_tokens: 2, output_tokens: 10, cache_read_input_tokens: 100, cache_creation_input_tokens: 50, cache_creation: { ephemeral_1h_input_tokens: 40, ephemeral_5m_input_tokens: 10 } }),
  reply("b", "claude-opus-5-5", { input_tokens: 1, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 20 }),
  reply("c", "<synthetic>", { input_tokens: 9, output_tokens: 9 }),
  JSON.stringify({ type: "user", message: { content: "say \"usage\"" } }),
  "not json \"usage\"",
].join("\n");

check("a reply written on several lines counts once, and a missing split counts as 5m writes", countClaude(claude), {
  "claude-opus-5-5": { tokens: { input: 3, output: 15, cacheRead: 100, cacheWrite5m: 30, cacheWrite1h: 40 } },
});

const pi = [
  JSON.stringify({ type: "message", message: { role: "assistant", model: "gpt-6", usage: { input: 10, output: 2, cacheRead: 5, cacheWrite: 1, cost: { total: 0.5 } } } }),
  JSON.stringify({ type: "message", message: { role: "assistant", model: "gpt-6", usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, cost: { total: 0.25 } } } }),
  JSON.stringify({ type: "message", message: { role: "user", usage: { input: 99 } } }),
].join("\n");
check("pi adds its tokens and the cost it recorded", countPi(pi), {
  "gpt-6": { tokens: { input: 11, output: 3, cacheRead: 5, cacheWrite5m: 1, cacheWrite1h: 0 }, recordedCost: 0.75 },
});

check("a cost is dollars per million tokens", costOf({ input: 1e6, output: 1e6, cacheRead: 1e6, cacheWrite5m: 1e6, cacheWrite1h: 1e6 }, defaultPrices["claude-opus-5-5"]!), 4 + 20 + 0.2 + 5 + 8);

const projects = join(home, "projects");
mkdirSync(join(projects, "s1", "subagents"), { recursive: true });
const main = join(projects, "s1.jsonl");
writeFileSync(main, claude);
writeFileSync(join(projects, "s1", "subagents", "agent-x.jsonl"), reply("z", "claude-haiku-5-5", { input_tokens: 1e6, output_tokens: 0 }));
writeFileSync(join(projects, "s1", "subagents", "other.txt"), "");
const piFile = join(projects, "p.jsonl");
writeFileSync(piFile, pi);
check("subagent transcripts sit in a folder named after the transcript", subagentTranscripts(main), [join(projects, "s1", "subagents", "agent-x.jsonl")]);

const cacheFile = join(home, "cache.json");
const counter = tokenCounter(cacheFile);
const counted = taskTokens([
  { agent: "claude", transcripts: [main], effort: "high" },
  { agent: "pi", transcripts: [piFile], effort: "medium" },
  { agent: "claude", transcripts: [join(projects, "gone.jsonl")] },
], { "claude-opus-5-5": defaultPrices["claude-opus-5-5"]! }, counter);
check("a task counts subagents and splits by agent, model and effort, biggest first", counted.parts.map(part => [part.agent, part.model, part.effort]), [
  ["claude", "claude-haiku-5-5", "high"], ["claude", "claude-opus-5-5", "high"], ["pi", "gpt-6", "medium"],
]);
check("a model with no price has no cost and is named", [counted.parts[0]!.cost, counted.unpriced], [undefined, ["claude-haiku-5-5"]]);
check("the total adds every part", counted.total.input, 1e6 + 3 + 11);
check("the cost adds the priced parts", Math.round(counted.cost * 1e6), Math.round((costOf({ input: 3, output: 15, cacheRead: 100, cacheWrite5m: 30, cacheWrite1h: 40 }, defaultPrices["claude-opus-5-5"]!) + 0.75) * 1e6));

counter.save();
writeFileSync(main, "");
const past = new Date(Date.now() - 60_000);
utimesSync(main, past, past);
const fresh = tokenCounter(cacheFile);
check("a changed transcript is read again", fresh.transcript(main, "claude"), {});
rmSync(main);
const later = tokenCounter(cacheFile);
later.transcript(piFile, "pi");
rmSync(piFile);
check("a transcript gone from disk keeps the count the cache holds", later.transcript(piFile, "pi")["gpt-6"]?.recordedCost, 0.75);

rmSync(home, { recursive: true, force: true });
console.log(fails === 0 ? "\nall ok" : `\n${fails} failed`);
process.exit(fails === 0 ? 0 : 1);
