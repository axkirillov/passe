import "./fixture-catalog.ts";
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

if (process.platform !== "darwin" && !process.env.DISPLAY) {
  console.log("SKIP theme UI: Electron needs a display");
  process.exit(0);
}
const home = mkdtempSync(join(tmpdir(), "passe-theme-ui-"));
const modelsFile = join(home, "task", "models.json");
mkdirSync(join(home, "task"));
copyFileSync("models.example.json", modelsFile);

const themes = join(home, "task", "themes");
const latte = (base: string) => `name: Latte\nbase: "${base}"\ncrust: "#dce0e8"\ntext: "#4c4f69"\n`;
const edited = latte("#ccd0da").replace("#dce0e8", "#d0d4e0");
mkdirSync(themes, { recursive: true });
writeFileSync(join(themes, "latte.yaml"), latte("#eff1f5"));
writeFileSync(join(home, "task", "passe.json"), JSON.stringify({ theme: "latte" }));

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
type State = { acting: boolean; editing: boolean; composing: boolean; settling: boolean; asking: boolean };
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
const variable = (view: string, name: string) => ask(view, `getComputedStyle(document.documentElement).getPropertyValue('--${name}').trim()`);
const rows = () => ask("workflow", "Array.from(document.querySelectorAll('.row .what')).map(e=>e.textContent)");
const says = () => ask("workflow", "Array.from(document.querySelectorAll('.row .says')).map(e=>e.textContent)");
const top = () => ask("settings", "window.settingsTop()") as Promise<{ key: string; text: string } | null>;
const themeTrouble = () => ask("tracker", "Array.from(document.querySelectorAll('.activity-item.attention')).filter(e=>e.querySelector('.activity-title')?.textContent==='Passe is using Macchiato').map(e=>e.querySelector('.activity-detail')?.textContent ?? '')") as Promise<string[]>;
async function becomes(view: string, name: string, value: string) {
  await wait(async () => ((await variable(view, name)) === value ? true : undefined));
}

try {
  await wait(() => output.includes('"editing":false') ? true : undefined);
  assert.equal(readFileSync(join(themes, "macchiato.yaml"), "utf8").split("\n")[1], 'rosewater: "#f4dbd6"');

  send("themes");
  await wait(() => output.includes('"editing":true') ? true : undefined);
  await becomes("workflow", "base", "#eff1f5");
  assert.equal(await variable("workflow", "text"), "#4c4f69");
  assert.equal(await variable("workflow", "pink"), "#f5bde6");
  assert.deepEqual(await rows(), ["latte", "macchiato", "new theme"]);
  assert.deepEqual(await says(), ["in use", "Macchiato", "type its name above"]);

  writeFileSync(join(themes, "latte.yaml"), latte("#e6e9ef"));
  await becomes("workflow", "base", "#e6e9ef");

  await ask("workflow", "(()=>{const f=document.getElementById('find');f.value='latte';f.dispatchEvent(new Event('input'));return true})()");
  send("press ctrl+j");
  await until((s) => s.settling && !s.editing);
  const opened = await wait(async () => (await top()) ?? undefined);
  assert.equal(opened.key, "theme:latte");
  assert.equal(opened.text, latte("#e6e9ef"));
  await becomes("settings", "crust", "#dce0e8");

  await ask("settings", `(()=>{const v=document.querySelector('.cm-content').cmTile.root.view;v.dispatch({changes:{from:0,to:v.state.doc.length,insert:${JSON.stringify(edited)}}});return true})()`);
  send("press shift+z"); send("press shift+z");
  await until((s) => !s.settling);
  assert.equal(readFileSync(join(themes, "latte.yaml"), "utf8"), edited);
  send("themes");
  await becomes("workflow", "crust", "#d0d4e0");
  send("press esc");
  await until((s) => !s.editing);

  writeFileSync(join(home, "task", "passe.json"), JSON.stringify({ theme: "nowhere" }));
  await wait(async () => ((await themeTrouble())?.some((said) => /There is no .*nowhere\.yaml/.test(said)) ? true : undefined));
  await becomes("workflow", "base", "#24273a");
  assert.equal((await state()).acting, false, "a broken theme opens no card");
  writeFileSync(join(home, "task", "passe.json"), JSON.stringify({ theme: "latte" }));
  await becomes("workflow", "base", "#ccd0da");

  writeFileSync(join(themes, "latte.yaml"), 'crust: #000000\n');
  const trouble = await wait(async () => {
    const said = await themeTrouble();
    return said?.length === 1 && /latte\.yaml/.test(said[0]) ? said[0] : undefined;
  });
  assert.match(trouble, /latte\.yaml: crust must be a colour like "#181926", in quotes/);
  await becomes("workflow", "crust", "#181926");
  await becomes("workflow", "base", "#24273a");
  assert.equal((await state()).acting, false);

  assert.doesNotMatch(errors, /uncaughtException|unhandledRejection/);
  console.log("real Electron themes: the chosen theme paints every pane, the list shows them, a save or an edit on disk recolours at once, and a broken theme falls back to Macchiato with one Activity item and no card");
} finally {
  if (child.exitCode === null) {
    send("quit");
    await Promise.race([new Promise((resolve) => child.once("exit", resolve)), new Promise((resolve) => setTimeout(resolve, 3000))]);
    if (child.exitCode === null) child.kill("SIGKILL");
  }
  rmSync(home, { recursive: true, force: true });
}
