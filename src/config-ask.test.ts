import { bodyOf, configAskPrompt, configAskReply, editorCommand } from "./config-ask.ts";
import { fixtureCatalog } from "./fixture-catalog.ts";
import { configureModels } from "./models.ts";

let fails = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${name}`);
  fails++;
  console.log(`FAIL ${name}\n     got  ${g}\n     want ${w}`);
}

const models = { kind: "models" } as const;
const flow = { kind: "workflow", name: "default" } as const;

const prompt = configAskPrompt(models, "  swap sol for gpt-7-sol \n", '{"models": []}\n\n', "provider model\nopenai-codex gpt-7-sol\n", "{}");
check("the prompt carries the request, trimmed", prompt.includes("The user asks:\nswap sol for gpt-7-sol\n"), true);
check("and the file as it stands, in its block", prompt.includes('```json\n{"models": []}\n```'), true);
check("and what pi lists", prompt.includes("Models reported by configured harnesses:\n```\nprovider model\nopenai-codex gpt-7-sol\n```"), true);
check("and asks for one json block back", prompt.includes("in one ```json block"), true);
check("the models prompt leaves the catalog out, it is the file", prompt.includes("Passe's model catalog:"), false);

const [piCommand, piArgs] = editorCommand("the prompt", {});
check("the built-in editor is pi Luna at low effort, with no tools", [piCommand, piArgs], ["pi", ["-p", "--no-tools", "--no-session", "--no-extensions", "--no-skills", "--no-context-files", "--model", "openai-codex/gpt-6-luna", "--thinking", "low", "the prompt"]]);
configureModels({ ...fixtureCatalog, editor: { agent: "claude", spec: "claude-opus-5-5", effort: "high" } });
const [claudeCommand, claudeArgs] = editorCommand("the prompt", {});
check("a Claude editor runs claude -p with no tools", [claudeCommand, claudeArgs], ["claude", ["-p", "--model", "claude-opus-5-5", "--effort", "high", "--no-session-persistence", "--setting-sources", "", "--tools", "", "--strict-mcp-config", "the prompt"]]);
check("and a reply with no block names it", configAskReply(models, "no block"), { ok: false, why: "claude-opus-5-5 did not reply with a json block." });
configureModels(fixtureCatalog);

const wf = configAskPrompt(flow, "use sol", "phases: []\n", "", '{"models": []}');
check("a workflow prompt names its file", wf.includes("~/.task/workflows/default.yaml"), true);
check("and asks for yaml", wf.includes("in one ```yaml block"), true);
check("and carries the catalog", wf.includes('Passe\'s model catalog:\n```json\n{"models": []}\n```'), true);

const themed = configAskPrompt({ kind: "theme", name: "latte" }, "warmer", 'crust: "#000000"\n', "", "{}");
check("a theme prompt names its file and the colours", [themed.includes("~/.task/themes/latte.yaml"), themed.includes("lavender"), themed.includes("in one ```yaml block")], [true, true, true]);
check("and leaves the catalog out", themed.includes("Passe's model catalog:"), false);

check("a reply with a block is the new file", configAskReply(models, 'Here:\n```json\n{"a": 1}\n```\n'), { ok: true, body: '{"a": 1}\n' });
check("a reply with no block is refused", configAskReply(models, "I changed it."), { ok: false, why: "gpt-6-luna did not reply with a json block." });
check("a yaml reply for models is refused too", configAskReply(models, "```yaml\na: 1\n```\n"), { ok: false, why: "gpt-6-luna did not reply with a json block." });
check("a workflow reply wants yaml", configAskReply(flow, "```yaml\nphases: []\n```"), { ok: true, body: "phases: []\n" });

check("the block reads back as it went in", bodyOf("Here:\n```json\n{}\n```\n", "json"), "{}\n");
check("a longer fence holds a fence inside", bodyOf("````yaml\na: ```sh```\n````\n", "yaml"), "a: ```sh```\n");
check("a reply with no block of its kind reads as nothing", bodyOf("# Models\n\n```sh\nls\n```\n", "json"), null);
check("an unclosed block reads as nothing", bodyOf("```json\n{}\n", "json"), null);
check("the last block of its kind wins", bodyOf("```json\n1\n```\n\n```json\n2\n```\n", "json"), "2\n");
check("a json fence inside another block is not the block", bodyOf("````md\n```json\n1\n```\n````\n", "json"), null);

console.log(fails === 0 ? "\nall ok" : `\n${fails} failed`);
process.exit(fails === 0 ? 0 : 1);
