import "./fixture-catalog.ts";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { seedModels } from "./fixture-models.ts";

if (process.platform !== "darwin" && !process.env.DISPLAY) {
  console.log("SKIP done open UI: Electron needs a display");
  process.exit(0);
}
const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-done-open-ui-")));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { installSessionPlugins } = await import("./fixture-session-plugins.ts");
installSessionPlugins();
const { installPlugins } = await import("./plugin-install.ts");
installPlugins("./plugins", ["done-tab"]);
mkdirSync(join(home, "task"), { recursive: true });
seedModels(join(home, "task"));
const { start } = await import("./log.ts");
const { taskHome, roundDir } = await import("./paths.ts");

const written = "20261001-100000-feed-export";
const unwritten = "20261001-110000-never-started";
const tree = join(home, "tree");
mkdirSync(tree);
start(written, "Ship the feed export fix.");
mkdirSync(roundDir(written), { recursive: true });
writeFileSync(join(roundDir(written), "accepted.md"), "Export the feed again\n");
writeFileSync(join(roundDir(written), "worktree"), tree);
const doneDir = join(taskHome(), "done");
const pluginDir = join(taskHome(), "plugins", "done");
const withLog = "20261001-100000-aaaaaaaa";
const withoutLog = "20261001-110000-bbbbbbbb";
const withoutTask = "20261001-120000-cccccccc";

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
async function ask(view: string, js: string): Promise<unknown> {
  const at = output.length;
  send(`ask ${view} ${js}`);
  return wait(() => {
    const line = output.slice(at).split("\n").find(line => line.startsWith(`ASK ${view} `));
    return line ? JSON.parse(line.slice(`ASK ${view} `.length)) : undefined;
  });
}
async function state(): Promise<{ browsing: boolean; paletting: boolean; acting: boolean; showing: string | null }> {
  const at = output.length;
  send("state");
  return wait(() => {
    const line = output.slice(at).split("\n").find(line => line.startsWith('{"showing"'));
    return line ? JSON.parse(line) : undefined;
  });
}
async function until(check: (value: Awaited<ReturnType<typeof state>>) => boolean) {
  return wait(async () => { const value = await state(); return check(value) ? value : undefined; });
}
const clickDone = (id: string) => ask("tracker", `(document.querySelector('.done-row[data-done="${id}"] .what').click(), true)`);
const pageText = (selector: string) => ask("logs", `document.querySelector(${JSON.stringify(selector)})?.textContent ?? ""`);
const hidden = (id: string) => ask("logs", `document.getElementById(${JSON.stringify(id)}).hasAttribute('data-hidden')`);
const attention = () => ask("tracker", "Array.from(document.querySelectorAll('.activity-item.attention')).map(e=>e.textContent)") as Promise<string[]>;
async function taskPageSettled() {
  return wait(async () => {
    const total = String(await pageText("#total"));
    return total && total !== "Loading task…" ? total : undefined;
  });
}
try {
  await wait(() => output.includes('"browsing":false') ? true : undefined);
  assert.equal(await wait(async () => {
    const hidden = await ask("tracker", "document.getElementById('done-tab')?.hasAttribute('data-hidden') ?? null");
    return typeof hidden === "boolean" ? hidden : undefined;
  }), true);
  assert.equal(existsSync(doneDir), false, "no plugin means no history directory");
  mkdirSync(doneDir);
  const ticket = { key: "EXAMPLE-1", url: "https://example.invalid/issue" };
  for (const [id, task] of [[withLog, written], [withoutLog, unwritten], [withoutTask, undefined]]) {
    writeFileSync(join(doneDir, `${id}.json`), JSON.stringify({ name: id, doneAt: Date.now(), ticket, task }));
  }
  mkdirSync(pluginDir, { recursive: true });
  writeFileSync(join(pluginDir, "package.json"), '{"type":"module"}\n');
  cpSync(new URL("../fixtures/passe-plugins/done/index.ts", import.meta.url), join(pluginDir, "index.ts"));
  await wait(async () => await ask("tracker", "document.querySelectorAll('.done-row').length") === 3 ? true : undefined);

  await clickDone(withLog);
  await until(value => value.browsing);
  assert.equal(await taskPageSettled(), "0 conversations", "the Done task's page is loaded, not the list");
  assert.equal(await pageText("#task-detail .task-title"), "Ship the feed export fix.");
  assert.match(String(await pageText("#task-detail .task-original")), /Export the feed again/);
  assert.equal(await hidden("task-detail"), false);
  assert.equal(await hidden("list"), true, "the task list stays out of the way");
  assert.equal(await hidden("trouble"), true);
  assert.equal(await ask("logs", "document.getElementById('browser-label').textContent"), "tasks");
  send("esc");
  await until(value => !value.browsing);
  console.log("ok   a Done item with a log opens that task's page, and Escape closes the pane");

  await clickDone(withoutLog);
  await until(value => value.browsing);
  assert.equal(await taskPageSettled(), "Task unavailable", "a Done task without a log fails on its own page");
  assert.equal(await hidden("trouble"), false);
  assert.match(String(await pageText("#trouble")), /log is missing or has no pages/);
  assert.equal(await hidden("list"), true, "and does not fall back to the list");
  assert.equal(await pageText("#task-detail .task-title"), unwritten);
  send("esc");
  await until(value => !value.browsing);
  console.log("ok   a Done item whose task has no log says so on the task page");

  await clickDone(withoutTask);
  await wait(async () => (await attention())?.some(text => text.includes("Task unavailable")) ? true : undefined);
  assert.ok((await attention()).some(text => text.includes("no task log belongs to this session")));
  assert.equal((await state()).browsing, false, "a Done item without a task opens nothing");
  console.log("ok   a Done item without a task posts an attention item instead of opening the list");
  assert.equal((await state()).acting, false, "a failure opens no card");

  send("run tasks");
  await until(value => value.browsing && !value.paletting);
  await wait(async () => await ask("logs", "document.getElementById('list').children.length") === 1 ? true : undefined);
  await clickDone(withLog);
  await wait(async () => await pageText("#task-detail .task-title") === "Ship the feed export fix." ? true : undefined);
  assert.equal(await taskPageSettled(), "0 conversations");
  assert.equal(await hidden("list"), true, "a Done click while the list is open replaces it with the task");
  send("esc");
  await until(value => !value.browsing);
  console.log("ok   a Done click over the open task list goes to that task");

  assert.doesNotMatch(errors, /uncaughtException|unhandledRejection/);
  console.log("real Electron Done box: three records, the task page, the missing-log page, the attention item and Escape passed");
} finally {
  if (child.exitCode === null) {
    send("quit");
    await Promise.race([new Promise(resolve => child.once("exit", resolve)), new Promise(resolve => setTimeout(resolve, 3000))]);
    if (child.exitCode === null) child.kill("SIGKILL");
  }
  rmSync(home, { recursive: true, force: true });
}
