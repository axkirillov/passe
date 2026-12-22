import "./fixture-catalog.ts";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { seedModels } from "./fixture-models.ts";

if (process.platform !== "darwin" && !process.env.DISPLAY) {
  console.log("SKIP plugin reload UI: Electron needs a display");
  process.exit(0);
}
const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-plugin-reload-ui-")));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
mkdirSync(join(home, "task"));
seedModels(join(home, "task"));
const { taskHome } = await import("./paths.ts");

let edits = 0;
function write(file: string, text: string) {
  const path = join(taskHome(), "plugins", "beat", file);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, `${text}\n//${"-".repeat(++edits)}\n`);
}
const beat = (stops: boolean) => `import { word } from "./word.ts";
let timer;
let beats = 0;
export const activity = {
  onReady(passe) { timer = setInterval(() => passe.post({ id: "beat:" + word, state: "offer", title: word + " ${stops ? "beats" : "ticks"} " + ++beats, action: "Ask" }), 200); },
  ${stops ? 'onStop(passe) { clearInterval(timer); passe.post({ id: "beat:" + word, state: "offer", title: "", gone: true }); },' : ""}
  onAction(id, passe) { if (id.startsWith("beat:")) passe.post({ id: "answer", state: "success", title: word + " answers" }); },
};`;
const word = (value: string) => `export const word = ${JSON.stringify(value)};`;
write("word.ts", word("one"));
write("index.ts", beat(true));
writeFileSync(join(taskHome(), "plugins", "beat", "package.json"), '{"type":"module"}\n');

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
const items = async () => String(await ask("Array.from(document.querySelectorAll('.activity-item')).map(e => e.textContent).join('\\n')"));
const shows = (pattern: RegExp) => wait(async () => pattern.test(await items()) ? true : undefined);
const hides = (pattern: RegExp) => wait(async () => pattern.test(await items()) ? undefined : true);
const press = (label: string) => ask(`Array.from(document.querySelectorAll('.activity-item button')).find(b => b.textContent.trim() === ${JSON.stringify(label)})?.click() ?? null`);

try {
  await shows(/one beats/);
  write("word.ts", word("two"));
  await shows(/two beats/);
  await hides(/one beats/);
  await press("Ask");
  await shows(/two answers/);
  assert.doesNotMatch(await items(), /Plugins changed/);
  console.log("ok   an edited helper replaces the running plugin, its timer and its buttons");

  write("word.ts", "export const word = ;");
  await shows(/Plugins did not reload/);
  await shows(/two beats/);
  write("word.ts", word("three"));
  await shows(/three beats/);
  await hides(/Plugins did not reload/);
  console.log("ok   a broken edit is reported while the previous code runs, and the repair clears the card");

  write("index.ts", beat(false));
  await shows(/three ticks/);
  write("word.ts", word("four"));
  await shows(/Plugins changed/);
  assert.match(await items(), /three ticks/);
  assert.doesNotMatch(await items(), /four/);
  console.log("ok   a plugin with background work and no onStop keeps running and asks for a restart");

  assert.doesNotMatch(errors, /uncaughtException|unhandledRejection/);
} finally {
  if (child.exitCode === null) {
    send("quit");
    await Promise.race([new Promise(resolve => child.once("exit", resolve)), new Promise(resolve => setTimeout(resolve, 3000))]);
    if (child.exitCode === null) child.kill("SIGKILL");
  }
  rmSync(home, { recursive: true, force: true });
}
