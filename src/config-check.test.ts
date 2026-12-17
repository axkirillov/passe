import { checkModels, checkWorkflow, listed, type Probe } from "./config-check.ts";
import { fixtureCatalog } from "./fixture-catalog.ts";

let fails = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${name}`);
  fails++;
  console.log(`FAIL ${name}\n     got  ${g}\n     want ${w}`);
}

function fake(pi: string[] | { why: string }, claudeFails: Record<string, string> = {}) {
  const asked: string[] = [];
  let listings = 0;
  const probe: Probe = {
    async list() {
      listings++;
      return Array.isArray(pi) ? new Set(pi) : pi;
    },
    async ask(agent, spec) {
      asked.push(spec);
      return claudeFails[spec] ?? null;
    },
  };
  return { probe, asked, listings: () => listings };
}

const known = ["openai-codex/gpt-6.2-astra", "openai-codex/gpt-6.2-sol", "openai-codex/gpt-6-luna"];
const saved = JSON.stringify(fixtureCatalog, null, 2) + "\n";
const edit = (change: (c: typeof fixtureCatalog) => void) => {
  const c = structuredClone(fixtureCatalog);
  change(c);
  return JSON.stringify(c, null, 2);
};

check(
  "pi --list-models is read as provider/model",
  [...listed("provider      model          context\nopenai-codex  gpt-6.2-sol      400K\nanthropic     claude-opus-5-5  1M\n\n")],
  ["openai-codex/gpt-6.2-sol", "anthropic/claude-opus-5-5"],
);

{
  const f = fake(known);
  check("the saved catalog unchanged passes", await checkModels(saved, saved, f.probe), []);
  check("and no Claude model it already had is called", f.asked, []);
}

{
  const f = fake(known);
  const problems = await checkModels("{ not json", saved, f.probe);
  check("text that is not json is one problem", problems.map((p) => p.text.startsWith("The file is not a valid catalog:")), [true]);
  check("and nothing is probed", [f.asked.length, f.listings()], [0, 0]);
}

{
  const problems = await checkModels(edit((c) => { c.defaults.pi = "nope"; }), saved, fake(known).probe);
  check("a default that is not in the catalog is one problem", problems.length, 1);
  check("and says why", problems[0].text.includes("default pi model"), true);
}

{
  const problems = await checkModels(edit((c) => { c.models[3].spec = "openai-codex/gpt-7-sol"; }), saved, fake(known).probe);
  check("a pi model pi does not list is a problem", problems, [{ text: "Model sol: pi does not list `openai-codex/gpt-7-sol`." }]);
}

{
  const problems = await checkModels(saved, saved, fake({ why: "pi: command not found" }).probe);
  check("pi failing to list is one problem", problems, [{ text: "`pi --list-models` failed, so pi models were not checked: pi: command not found" }]);
}

{
  const f = fake(known, { "claude-opus-6": "It may not exist" });
  const problems = await checkModels(edit((c) => { c.models[0].spec = "claude-opus-6"; }), saved, f.probe);
  check("a changed Claude model is called once", f.asked, ["claude-opus-6"]);
  check("and a failed call is a problem", problems, [{ text: "Model opus: Claude Code did not answer as `claude-opus-6`: It may not exist" }]);
}

{
  const f = fake(known);
  await checkModels(saved, null, f.probe);
  check("with no saved file every Claude model is new", f.asked, ["claude-opus-5-5", "claude-fable-5-2"]);
}

{
  const f = fake(known);
  await checkModels(saved, "{ broken", f.probe);
  check("a broken saved file counts as none", f.asked, ["claude-opus-5-5", "claude-fable-5-2"]);
}

{
  const problems = await checkModels(edit((c) => { c.expo = { agent: "pi", spec: "openai-codex/gpt-7-sol", effort: "xhigh", interactive: true }; }), saved, fake(known).probe);
  check("a pi expo pi does not list is a problem", problems, [{ text: "The expo: pi does not list `openai-codex/gpt-7-sol`." }]);
}

{
  const f = fake(known, { "haiku": "It may not exist" });
  const problems = await checkModels(edit((c) => { c.expo = { agent: "claude", spec: "haiku", effort: "high", interactive: true }; }), saved, f.probe);
  check("a changed Claude expo is called once", f.asked, ["haiku"]);
  check("and a failed call is a problem", problems, [{ text: "The expo: Claude Code did not answer as `haiku`: It may not exist" }]);
}

{
  const { expo, ...rest } = fixtureCatalog;
  const problems = await checkModels(JSON.stringify(rest), saved, fake(known).probe);
  check("a catalog without an expo is one problem", problems.map((p) => p.text.includes("expo and editor are required")), [true]);
}

{
  const f = fake(known, { "haiku": "It may not exist" });
  const problems = await checkModels(edit((c) => { c.editor = { agent: "claude", spec: "haiku", effort: "low" }; }), saved, f.probe);
  check("a changed Claude editor is called once", f.asked, ["haiku"]);
  check("and a failed call names the editor", problems, [{ text: "The editor: Claude Code did not answer as `haiku`: It may not exist" }]);
}

{
  const problems = await checkModels(edit((c) => { c.editor.spec = "openai-codex/gpt-7-sol"; }), saved, fake(known).probe);
  check("a pi editor pi does not list is a problem", problems, [{ text: "The editor: pi does not list `openai-codex/gpt-7-sol`." }]);
}

{
  const { editor, ...rest } = fixtureCatalog;
  const problems = await checkModels(JSON.stringify(rest), saved, fake(known).probe);
  check("a catalog without an editor is one problem", problems.map((p) => p.text.includes("editor are required")), [true]);
}

{
  const { expo, ...rest } = fixtureCatalog;
  const problems = await checkModels(JSON.stringify({ ...rest, router: expo }), saved, fake(known).probe);
  check("the old router key is refused", problems.length, 1);
}

const workflow = (model: string, agent = "claude") => `phases:
  - name: build
    agent: ${agent}
    model: ${model}
    effort: high
    instruction: Build it.
`;

{
  const f = fake(known);
  check("a workflow unchanged passes", await checkWorkflow(workflow("opus"), workflow("opus"), f.probe), []);
  check("and calls nobody", f.asked, []);
}

{
  const f = fake(known);
  const problems = await checkWorkflow("phases: [", null, f.probe);
  check("yaml that does not parse is one problem", problems.map((p) => p.text.startsWith("The file is not a valid workflow:")), [true]);
  check("and nothing is probed", [f.asked.length, f.listings()], [0, 0]);
}

{
  const f = fake(known, { "claude-opus-6": "It may not exist" });
  const problems = await checkWorkflow(workflow("claude-opus-6"), workflow("opus"), f.probe);
  check("a phase on a new Claude model is called", f.asked, ["claude-opus-6"]);
  check("and its failure names the phase", problems, [{ text: "Phase build: Claude Code did not answer as `claude-opus-6`: It may not exist" }]);
}

{
  const problems = await checkWorkflow(workflow("openai-codex/gpt-9", "pi"), null, fake(known).probe);
  check("a pi phase on a model pi does not list is a problem", problems, [{ text: "Phase build: pi does not list `openai-codex/gpt-9`." }]);
}

console.log(fails === 0 ? "\nall ok" : `\n${fails} failed`);
process.exit(fails === 0 ? 0 : 1);
