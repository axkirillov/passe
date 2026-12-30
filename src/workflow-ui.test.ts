import "./fixture-catalog.ts";
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { harnessSettingsFile, seedModels } from "./fixture-models.ts";
import { plantWorkflows } from "./fixture-workflows.ts";

if (process.platform !== "darwin" && !process.env.DISPLAY) {
  console.log("SKIP workflow UI: Electron needs a display");
  process.exit(0);
}
const home = mkdtempSync(join(tmpdir(), "passe-workflow-ui-"));
const bin = join(home, ".local", "bin");
mkdirSync(bin, { recursive: true });
const piFile = harnessSettingsFile(join(home, "task"), "pi");
mkdirSync(join(home, "task"));
seedModels(join(home, "task"));
const seeded = readFileSync(piFile, "utf8");
mkdirSync(join(home, "task", "plugins", "workflows"), { recursive: true });
writeFileSync(join(home, "task", "plugins", "package.json"), JSON.stringify({ type: "module" }));
cpSync(join("plugins", "workflows"), join(home, "task", "plugins", "workflows"), { recursive: true });

function tool(name: string, body: string) {
  writeFileSync(join(bin, name), body);
  chmodSync(join(bin, name), 0o755);
}
const shipOnly = `phases:
  - name: ship
    agent: claude
    model: claude-opus-5-5
    effort: high
    instruction: Ship it with care.
`;
tool("pi", `#!/bin/sh
if [ "$1" = "--list-models" ]; then
  printf 'provider      model\\nopenai-codex  gpt-6.2-astra\\nopenai-codex  gpt-6-luna\\nopenai-codex  gpt-6.2-sol\\n'
  exit 0
fi
exit 1
`);
tool("claude", `#!/bin/sh
echo "$*" >> "$HOME/claude.log"
case "$*" in *claude-bogus*) echo "There's an issue with the selected model (claude-bogus). It may not exist."; exit 1;; esac
echo ok
`);

const electron = createRequire(import.meta.url)("electron") as string;
execFileSync(process.execPath, ["build.mjs"], { stdio: "pipe" });
const child = spawn(electron, ["dist/passe.cjs"], {
  env: { ...process.env, HOME: home, RELAY_QUEUE_DIR: join(home, "queue"), PASSE_HEADLESS: "1", RELAY_BIN: "" },
  stdio: ["pipe", "pipe", "pipe"],
});
let output = "";
let errors = "";
child.stdout.setEncoding("utf8"); child.stdout.on("data", (chunk) => { output += chunk; });
child.stderr.setEncoding("utf8"); child.stderr.on("data", (chunk) => { errors += chunk; });
const delay = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));
async function wait<T>(read: () => T | undefined | Promise<T | undefined>): Promise<T> {
  const end = Date.now() + 20_000;
  do {
    const value = await read();
    if (value !== undefined) return value;
    if (child.exitCode !== null) throw new Error(`Electron exited: ${errors}`);
    await delay();
  } while (Date.now() < end);
  throw new Error(`timed out: ${output.slice(-2500)}\n${errors}`);
}
function send(command: string) { child.stdin.write(command + "\n"); }
async function ask(view: string, js: string): Promise<unknown> {
  const at = output.length;
  send(`ask ${view} ${js}`);
  const end = Date.now() + 20_000;
  while (Date.now() < end) {
    const line = output.slice(at).split("\n").find((l) => l.startsWith(`ASK ${view} `));
    if (line) return JSON.parse(line.slice(`ASK ${view} `.length));
    if (child.exitCode !== null) throw new Error(`Electron exited: ${errors}`);
    await delay();
  }
  throw new Error(`no answer from ${view}: ${output.slice(-2500)}\n${errors}`);
}
type State = { editing: boolean; composing: boolean; settling: boolean };
async function state(): Promise<State> {
  const at = output.length;
  send("state");
  const end = Date.now() + 20_000;
  while (Date.now() < end) {
    const line = output.slice(at).split("\n").find((l) => l.startsWith('{"showing"'));
    if (line) return JSON.parse(line);
    await delay();
  }
  throw new Error(`no state: ${output.slice(-2500)}\n${errors}`);
}
async function until(check: (s: State) => boolean): Promise<State> {
  return wait(async () => {
    const s = await state();
    return check(s) ? s : undefined;
  });
}
async function find(value: string) {
  await ask("workflow", `(()=>{const f=document.getElementById('find');f.value=${JSON.stringify(value)};f.dispatchEvent(new Event('input'));return true})()`);
  await delay();
}
const rows = () => ask("workflow", "Array.from(document.querySelectorAll('.row .what')).map(e=>e.textContent)");
const top = () => ask("settings", "window.settingsTop()") as Promise<{ key: string; text: string } | null>;
const under = () => ask("settings", "document.getElementById('under').textContent");
const popup = () => ask("settings", "(()=>{const o=document.getElementById('overlay');return o.dataset.show===undefined?null:o.textContent.replace(/\\s+/g,' ').trim()})()") as Promise<string | null>;
async function popupSaying(pattern: RegExp): Promise<string> {
  return wait(async () => {
    const said = await popup();
    return said && pattern.test(said) ? said : undefined;
  });
}
async function write(text: string) {
  await ask("settings", `(()=>{const v=document.querySelector('.cm-content').cmTile.root.view;v.dispatch({changes:{from:0,to:v.state.doc.length,insert:${JSON.stringify(text)}}});return true})()`);
}
const click = (id: string) => ask("settings", `document.getElementById('${id}').click();true`);
async function comparison(pattern: RegExp) {
  return wait(async () => {
    const text = await ask("settings", "document.querySelector('#history-panel[open] #changes')?.textContent ?? ''");
    return typeof text === "string" && pattern.test(text) ? text : undefined;
  });
}
async function selectRevision(id: "from" | "to", index: number) {
  await ask("settings", `(()=>{const s=document.getElementById('${id}');s.selectedIndex=${index};s.dispatchEvent(new Event('change'));return true})()`);
}
const refusal = () => ask("settings", "(()=>{const n=document.getElementById('note');if(!/Not saved/.test(n.textContent))return null;return [n.textContent,...Array.from(document.querySelectorAll('.cm-problem')).map(e=>e.textContent)].join(' ')})()") as Promise<string | null>;
async function refused(): Promise<string> {
  assert.equal(await popup(), null);
  return wait(async () => (await refusal()) ?? undefined);
}
async function back() {
  await ask("settings", "(()=>{document.getElementById('note').textContent='';return true})()");
}
const bogus = `phases:
  - name: ship
    agent: claude
    model: claude-bogus
    effort: high
    instruction: Ship it.
`;
const flows = join(home, "task", "workflows");
mkdirSync(flows);
plantWorkflows(flows);
const calls = () => readFileSync(join(home, "claude.log"), "utf8").split("\n").filter(Boolean).length;
try {
  await wait(() => output.includes('"editing":false') ? true : undefined);
  send("workflows");
  await wait(() => output.includes('"editing":true') ? true : undefined);
  const first = await wait(async () => {
    const r = (await rows()) as string[];
    return r.length ? r : undefined;
  });
  assert.deepEqual(first, ["bug", "feature", "new workflow"]);

  await find("dep");
  assert.deepEqual(await rows(), ["new workflow dep"]);
  await find("feature");
  assert.deepEqual(await rows(), ["feature"]);
  await find("bad name");
  send("press ctrl+j"); await delay(200);
  assert.match(String(await ask("workflow", "document.getElementById('trouble').textContent")), /letters, digits, dashes or underscores/);
  assert.equal((await state()).settling, false);

  await find("deploy-only");
  send("press ctrl+j");
  await until((s) => s.settling && !s.editing);
  const fresh = await wait(async () => (await top()) ?? undefined);
  assert.equal(fresh.key, "workflow:deploy-only");
  assert.match(fresh.text, /^phases:\n {2}- name: work\n/);
  await click("history");
  await comparison(/No revisions yet/);
  await click("back");
  assert.equal((await top())?.text, fresh.text);

  await write(bogus);
  send("press shift+z"); send("press shift+z");
  const failed = await refused();
  assert.match(failed, /Phase ship: Claude Code did not answer as `claude-bogus`: There's an issue/);
  assert.equal(existsSync(join(flows, "deploy-only.yaml")), false);
  await back();
  send("press shift+z"); send("press shift+z");
  assert.match(await refused(), /Claude Code did not answer as `claude-bogus`/);
  assert.equal(existsSync(join(flows, "deploy-only.yaml")), false);
  assert.equal(calls(), 2);
  await back();
  const fixed = bogus.replace("claude-bogus", "claude-opus-5-5");
  await write(fixed);
  send("press shift+z"); send("press shift+z");
  await until((s) => !s.settling);
  assert.equal(readFileSync(join(flows, "deploy-only.yaml"), "utf8"), fixed);
  assert.equal(calls(), 3);

  send("composer");
  await wait(() => output.includes('"at":"text"') ? true : undefined);
  assert.deepEqual(await ask("composer", "Array.from(document.querySelectorAll('[data-workflow]')).map(e=>e.dataset.workflow)"), ["bug", "deploy-only", "feature"]);
  send("esc"); await delay(200);

  const before = readFileSync(join(flows, "feature.yaml"), "utf8");
  send("workflows"); await delay(200);
  await find("feature");
  send("press ctrl+j");
  await until((s) => s.settling && !s.editing);
  assert.equal((await top())?.text.trimEnd(), before.trimEnd());
  await write("phases: []\n");

  send("plugin pi");
  await wait(async () => ((await top())?.key === "plugin:pi" ? true : undefined));
  assert.match(String(await under()), /under it: Workflow feature/);
  send("press shift+z"); send("press shift+z");
  await popupSaying(/nothing changed/);
  await wait(async () => ((await top())?.key === "workflow:feature" ? true : undefined));
  assert.equal((await top())?.text, "phases: []\n");
  assert.equal(await under(), "");

  send("press shift+z"); send("press shift+z");
  const invalid = await refused();
  assert.match(invalid, /phases must be a nonempty list/);
  await back();
  send("press shift+z"); send("press shift+z");
  await refused();
  await back();
  assert.equal(readFileSync(join(flows, "feature.yaml"), "utf8"), before);

  await write(shipOnly);
  send("press shift+z"); send("press shift+z");
  await until((s) => !s.settling);
  assert.equal(readFileSync(join(flows, "feature.yaml"), "utf8"), shipOnly);

  send("workflows");
  await until(s => s.editing);
  await find("feature");
  send("press ctrl+j");
  await wait(async () => (await top())?.key === "workflow:feature" ? true : undefined);
  await click("history");
  assert.match(await comparison(/name: research/), /Ship it with care/);
  assert.equal(await ask("settings", "document.querySelector('#to').selectedIndex"), 1);
  assert.equal(await ask("settings", "document.querySelectorAll('#changes key').length"), 0);
  send("press escape");
  await wait(async () => (await top())?.text === shipOnly ? true : undefined);
  const draft = shipOnly.replace("Ship it with care", "Unsaved draft");
  await write(draft);
  await click("history");
  assert.match(await comparison(/Unsaved draft/), /Ship it with care/);
  await selectRevision("to", 1);
  await comparison(/name: research/);
  await selectRevision("from", 1);
  const savedPair = await comparison(/Ship it with care/);
  assert.match(savedPair, /name: research/);
  assert.doesNotMatch(savedPair, /Unsaved draft/);
  await click("restore");
  assert.equal((await top())?.text, before);
  assert.equal(readFileSync(join(flows, "feature.yaml"), "utf8"), shipOnly);
  send("press u");
  await wait(async () => (await top())?.text === draft ? true : undefined);
  await click("history");
  await comparison(/Unsaved draft/);
  await selectRevision("to", 1);
  await comparison(/name: research/);
  await click("restore");
  send("press shift+z"); send("press shift+z");
  await until(s => !s.settling);
  assert.equal(readFileSync(join(flows, "feature.yaml"), "utf8"), before);
  assert.equal(readdirSync(join(flows, ".history", "feature")).length, 3);

  send("plugin pi");
  const models = await wait(async () => (await top()) ?? undefined);
  assert.equal(await ask("settings", "document.querySelector('#history').hasAttribute('data-hidden')"), true);
  const shipped = JSON.parse(models.text);
  const wrong = structuredClone(shipped);
  wrong.models.find((m: { id: string }) => m.id === "sol").spec = "openai-codex/gpt-7-sol";
  await write(JSON.stringify(wrong, null, 2));
  send("press shift+z"); send("press shift+z");
  assert.match(await refused(), /Model sol: pi does not list `openai-codex\/gpt-7-sol`\./);
  assert.equal(readFileSync(piFile, "utf8"), seeded);
  await back();
  const right = structuredClone(shipped);
  right.models.find((m: { id: string }) => m.id === "sol").label = "Six Sol";
  await write(JSON.stringify(right, null, 2));
  send("press shift+z"); send("press shift+z");
  await until((s) => !s.settling);
  assert.equal(JSON.parse(readFileSync(piFile, "utf8")).models.find((m: { id: string }) => m.id === "sol").label, "Six Sol");

  send("plugin pi");
  await wait(async () => ((await top())?.key === "plugin:pi" ? true : undefined));
  await write("{}");
  send("press shift+;");
  await wait(async () => ((await ask("settings", "!!document.querySelector('.cm-vim-panel input')")) ? true : undefined));
  await ask("settings", "(()=>{const i=document.querySelector('.cm-vim-panel input');i.value='q';i.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',keyCode:13,bubbles:true}));return true})()");
  await until((s) => !s.settling);
  assert.equal(JSON.parse(readFileSync(piFile, "utf8")).models.find((m: { id: string }) => m.id === "sol").label, "Six Sol");

  assert.equal(existsSync(join(home, "task", "pages")), false);
  assert.doesNotMatch(errors, /uncaughtException|unhandledRejection/);
  console.log("real Electron settings editor: picker, problems that block every save, stacked files, a checked models save and :q passed");
} finally {
  if (child.exitCode === null) {
    send("quit");
    await Promise.race([new Promise((resolve) => child.once("exit", resolve)), new Promise((resolve) => setTimeout(resolve, 3000))]);
    if (child.exitCode === null) child.kill("SIGKILL");
  }
  rmSync(home, { recursive: true, force: true });
}
