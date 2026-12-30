import "./fixture-catalog.ts";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { readFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { seedModels } from "./fixture-models.ts";

if (process.platform !== "darwin" && !process.env.DISPLAY) {
  console.log("SKIP panel plugins UI: Electron needs a display");
  process.exit(0);
}
const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-panel-plugins-ui-")));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
mkdirSync(join(home, "task"));
seedModels(join(home, "task"));
const { taskHome } = await import("./paths.ts");

function install(name: string, index: string, panel: string) {
  const dir = join(taskHome(), "plugins", name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "package.json"), '{"type":"module"}\n');
  writeFileSync(join(dir, "panel.ts"), panel);
  writeFileSync(join(dir, "index.ts"), index);
}

const electron = createRequire(import.meta.url)("electron") as string;
execFileSync(process.execPath, ["build.mjs"], { stdio: "pipe" });
const child = spawn(electron, ["dist/passe.cjs"], {
  env: { ...process.env, HOME: home, RELAY_QUEUE_DIR: join(home, "queue"), PASSE_HEADLESS: "1", RELAY_BIN: "" },
  stdio: ["pipe", "pipe", "pipe"],
});
let output = "";
let errors = "";
child.stdout.setEncoding("utf8"); child.stdout.on("data", chunk => { output += chunk; });
child.stderr.setEncoding("utf8"); child.stderr.on("data", chunk => { errors += chunk; });
const delay = () => new Promise(resolve => setTimeout(resolve, 50));
async function wait<T>(read: () => T | undefined | Promise<T | undefined>): Promise<T> {
  const until = Date.now() + 20_000;
  do {
    const value = await read();
    if (value !== undefined) return value;
    if (child.exitCode !== null) throw new Error(`Electron exited: ${errors}`);
    await delay();
  } while (Date.now() < until);
  throw new Error(`timed out: ${output.slice(-2500)}\n${errors}`);
}
function send(command: string) { child.stdin.write(command + "\n"); }
async function ask(js: string): Promise<unknown> {
  const at = output.length;
  send(`ask tracker ${js}`);
  return wait(() => {
    const line = output.slice(at).split("\n").find(line => line.startsWith("ASK tracker "));
    return line ? JSON.parse(line.slice("ASK tracker ".length)) : undefined;
  });
}
const tabIds = () => ask("Array.from(document.querySelectorAll('.left-tabs [role=tab]')).filter(t => !t.hasAttribute('data-hidden')).map(t => t.id).join(',')");
async function tabsBecome(expected: string) {
  return wait(async () => await tabIds() === expected ? true : undefined);
}
const text = (selector: string) => ask(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? null`);

try {
  await tabsBecome("activity-tab");
  const { installPlugins, removePlugin } = await import("./plugin-install.ts");
  const activityFile = join(taskHome(), "plugins", "activity-tab", "panel.ts");
  const original = readFileSync(activityFile, "utf8");
  await wait(async () => await ask("!!document.querySelector('.activity-panel')") ? true : undefined);
  writeFileSync(activityFile, original.replace('element.classList.add("activity-panel")', 'element.classList.add("activity-panel", "reloaded")'));
  await wait(async () => await ask("!!document.querySelector('.activity-panel.reloaded')") ? true : undefined);
  writeFileSync(activityFile, original);
  await wait(async () => await ask("!!document.querySelector('.activity-panel:not(.reloaded)')") ? true : undefined);
  console.log("ok   the installed Activity renderer reloads in place");

  installPlugins("./plugins", ["inbox-tab"]);
  await tabsBecome("activity-tab,inbox-tab");
  removePlugin("inbox-tab");
  await tabsBecome("activity-tab");
  console.log("ok   the Inbox tab appears only while its plugin is installed");

  install("hello", `
export const panel = {
  id: "hello",
  title: "hello",
  serve(api) {
    return {
      receive(message) {
        setTimeout(() => api.send("pushed"), 0);
        return "pong:" + message;
      },
    };
  },
};
`, `
type Api = { count(n: number): void; send(message: unknown): Promise<unknown>; onMessage(handler: (message: unknown) => void): () => void };
export function mount(element: HTMLElement, api: Api): void {
  element.textContent = "hello from a plugin";
  api.count(2);
  api.onMessage((message: unknown) => { element.dataset.pushed = String(message); });
  void api.send("ping").then((reply: unknown) => { element.dataset.reply = String(reply); });
}
`);
  await tabsBecome("activity-tab,hello-tab");
  assert.equal(await text("#hello-panel"), "hello from a plugin");
  assert.equal(await text("#hello-tab .count"), "2");
  await wait(async () => await ask("document.getElementById('hello-panel').dataset.reply ?? null") === "pong:ping" ? true : undefined);
  await wait(async () => await ask("document.getElementById('hello-panel').dataset.pushed ?? null") === "pushed" ? true : undefined);
  console.log("ok   an installed plugin's TypeScript panel adds a tab after the defaults, sets its count and talks to its index.ts both ways");

  install("my-inbox", `export const panel = { id: "inbox", title: "later" };\n`, `export function mount(element: HTMLElement): void { element.textContent = "my own inbox"; }\n`);
  await wait(async () => await text("#inbox-panel") === "my own inbox" ? true : undefined);
  assert.equal(await text("#inbox-tab"), "later");
  assert.equal(await tabIds(), "activity-tab,hello-tab,inbox-tab", "the new inbox follows hello");
  console.log("ok   a plugin can supply a different Inbox tab");

  const strip = "document.querySelector('.left-tabs')";
  await ask(`(${strip}.style.width = '90px', true)`);
  assert.equal(await ask(`${strip}.scrollWidth > ${strip}.clientWidth`), true);
  assert.equal(await ask(`${strip}.offsetHeight - ${strip}.clientHeight`), 0, "overflowing tabs take no height for a scrollbar");
  const fades = (expected: string) => wait(async () => await ask(`['--tabs-before', '--tabs-after'].map(name => getComputedStyle(${strip}).getPropertyValue(name)).join(',')`) === expected ? true : undefined);
  await fades("0px,24px");
  await ask("(document.getElementById('inbox-tab').click(), true)");
  assert.equal(await ask(`${strip}.scrollLeft > 0`), true, "choosing a cut-off tab brings it into view");
  await ask(`(${strip}.scrollLeft = 0, ${strip}.dispatchEvent(new WheelEvent('wheel', { deltaY: 30 })), true)`);
  assert.equal(await ask(`${strip}.scrollLeft > 0`), true, "a vertical wheel moves the tabs sideways");
  await ask(`(${strip}.scrollLeft = ${strip}.scrollWidth, true)`);
  await fades("24px,0px");
  await ask(`(${strip}.style.width = '', document.getElementById('activity-tab').click(), true)`);
  await fades("0px,0px");
  console.log("ok   overflowing tabs fade at the cut-off edge and scroll without a scrollbar");

  writeFileSync(join(taskHome(), "passe.json"), JSON.stringify({ tabs: ["hello", "activity"] }));
  await tabsBecome("hello-tab,activity-tab");
  assert.equal(await ask("document.getElementById('inbox-panel')"), null, "a tab left out of the setting is taken away");
  console.log("ok   tabs in passe.json orders the tabs and drops the ones it leaves out");

  writeFileSync(join(taskHome(), "passe.json"), JSON.stringify({ tabs: ["nowhere", "activity"] }));
  await tabsBecome("activity-tab");
  await wait(async () => {
    const said = await ask("Array.from(document.querySelectorAll('.activity-item.attention')).map(e => e.textContent).join('\\n')");
    return String(said).includes("which no plugin provides") ? true : undefined;
  });
  console.log("ok   a tab ID no plugin provides is named under Activity");

  const init = join(taskHome(), "init.ts");
  writeFileSync(init, readFileSync(init, "utf8").replace('passe.use("./plugins/activity-tab");', ""));
  await tabsBecome("");
  assert.equal(await ask("document.getElementById('activity-panel')"), null);
  console.log("ok   disabling Activity leaves no built-in renderer");

  assert.doesNotMatch(errors, /uncaughtException|unhandledRejection/);
} finally {
  if (child.exitCode === null) {
    send("quit");
    await Promise.race([new Promise(resolve => child.once("exit", resolve)), new Promise(resolve => setTimeout(resolve, 3000))]);
    if (child.exitCode === null) child.kill("SIGKILL");
  }
  rmSync(home, { recursive: true, force: true });
}
