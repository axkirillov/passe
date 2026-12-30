import "./fixture-catalog.ts";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installPlacesFixture } from "./fixture-machines.ts";
import { seedModels } from "./fixture-models.ts";

if (process.platform !== "darwin" && !process.env.DISPLAY) {
  console.log("SKIP task history UI: Electron needs a display");
  process.exit(0);
}
const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-task-history-ui-")));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { installRequests } = await import("./fixture-requests.ts");
installRequests(process.env.RELAY_QUEUE_DIR);
const { installSessionPlugins } = await import("./fixture-session-plugins.ts");
installSessionPlugins();
mkdirSync(join(home, "task"), { recursive: true });
seedModels(join(home, "task"));
installPlacesFixture(join(home, "task"), home);
const { start } = await import("./log.ts");
const { rememberSession, endSession } = await import("./task-history.ts");
const park = await import("./parked.ts");
const { roundDir } = await import("./paths.ts");
const { tasksDir } = await import("@axkirillov/relay-contract/paths");
const id = "20261001-100000-task-continuity";
const tree = join(home, "tree-that-is-gone");
start(id, "Follow the task through two agents.");
const round = roundDir(id);
mkdirSync(round, { recursive: true });
writeFileSync(join(round, "accepted.md"), "Original human request <script>not code</script>\n");
writeFileSync(join(round, "worktree"), tree);
rememberSession(id, { agent: "claude", sessionId: "first", cwd: tree, startedAt: 100, model: "opus" }, "/first.jsonl", undefined, 150);
endSession(id, { agent: "claude", sessionId: "first" }, 200);
const secondTranscript = join(home, "second.jsonl");
writeFileSync(secondTranscript, "");
rememberSession(id, { agent: "pi", sessionId: "second", cwd: tree, startedAt: 210, model: "sol" }, secondTranscript, { agent: "claude", sessionId: "first" }, 250);

function request(name: string) {
  const folder = join(home, name);
  const ledger = join(tasksDir(), "continuity");
  mkdirSync(folder, { recursive: true });
  mkdirSync(ledger, { recursive: true });
  writeFileSync(join(ledger, "task"), tree);
  writeFileSync(join(ledger, name), "");
  writeFileSync(join(folder, "sent.md"), "# A task request\n");
  writeFileSync(join(folder, "accepted.md"), "# A task request\n");
  writeFileSync(join(folder, "meta.json"), JSON.stringify({ cwd: tree }));
}
request("20261002-100000-first-request");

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
try {
  await wait(() => output.includes('"browsing":false') ? true : undefined);
  const originalScreen = (await state()).showing;
  send("palette");
  await until(value => value.paletting);
  await wait(async () => {
    const names = await ask("palette", "Array.from(document.querySelectorAll('.row')).map(e=>e.textContent)") as string[];
    return names?.some(name => name.startsWith("tTasks")) ? names : undefined;
  });
  const paletteNames = "Array.from(document.querySelectorAll('.row')).map(row=>row.dataset.command)";
  const search = (text: string) => ask("palette", `(() => { const find = document.getElementById('find'); find.value = ${JSON.stringify(text)}; find.dispatchEvent(new Event('input')); return document.activeElement.id; })()`);
  assert.equal(await search("newest reader"), "find", "the search field has the keys when the palette opens");
  assert.deepEqual(await ask("palette", paletteNames), ["artifacts"]);
  await search("nothing is called this");
  assert.deepEqual(await ask("palette", paletteNames), []);
  assert.equal(await ask("palette", "document.getElementById('quiet').hasAttribute('data-hidden')"), false);
  await search("t");
  assert.equal((await ask("palette", paletteNames) as string[])[0], "tasks");
  send("press ctrl+j");
  await until(value => value.browsing && !value.paletting);
  await wait(async () => await ask("logs", "document.getElementById('list').children.length") === 1 ? true : undefined);
  assert.equal(await ask("logs", "document.getElementById('browser-label').textContent"), "tasks");
  send("press ctrl+j");
  await wait(async () => await ask("logs", "!document.getElementById('task-detail').hasAttribute('data-hidden')") ? true : undefined);
  assert.equal(await ask("logs", "document.querySelectorAll('#task-detail .requests .request').length"), 1);
  request("20261002-110000-later-request");
  const content = String(await ask("logs", "document.getElementById('task-detail').textContent"));
  assert.match(content, /Original human request <script>not code<\/script>/);
  assert.equal(await ask("logs", "document.querySelector('.task-schedule') === null"), true);
  assert.equal(await ask("logs", "document.querySelector('#task-detail [aria-selected=true]').textContent"), "Conversations 2");
  assert.equal(await ask("logs", "document.querySelector('#task-detail .task-title').textContent"), "Follow the task through two agents.");
  assert.match(content, /Opus/);
  assert.match(content, /sol/);
  assert.match(content, /continues claude/);
  assert.equal(await ask("logs", "document.querySelector('#task-detail .conversation').classList.contains('linked')"), true);
  assert.equal(await ask("logs", "document.querySelector('#task-detail .task-reopen').hasAttribute('data-on')"), true);
  assert.equal(await ask("logs", "document.getElementById('open-key').textContent"), "reopen");
  assert.equal(await ask("logs", "document.getElementById('keys').hasAttribute('data-hidden')"), false);
  assert.equal(await ask("logs", "document.querySelector('#task-detail .conversation .more').hasAttribute('data-hidden')"), true);
  send("press ctrl+p");
  await wait(async () => await ask("logs", "document.querySelector('#task-detail .open-log').hasAttribute('data-on')") ? true : undefined);
  assert.equal(await ask("logs", "document.getElementById('open-key').textContent"), "open log");
  send("press ctrl+n");
  await wait(async () => await ask("logs", "document.querySelector('#task-detail .task-reopen').hasAttribute('data-on')") ? true : undefined);
  send("press enter");
  await wait(async () => await ask("logs", "document.querySelector('#task-detail .ask')?.textContent?.startsWith('reopen Follow the task through two agents. on:') ?? false") ? true : undefined);
  assert.equal(await ask("logs", "document.getElementById('open-key').textContent"), "reopen it");
  send("esc");
  await wait(async () => await ask("logs", "!document.getElementById('task-detail').hasAttribute('data-hidden') && document.querySelector('#task-detail .ask') === null") ? true : undefined);
  assert.equal(await ask("logs", "document.getElementById('open-key').textContent"), "reopen", "Escape closes the picker and keeps the task page");
  send("esc");
  await wait(async () => await ask("logs", "document.getElementById('task-detail').hasAttribute('data-hidden')") ? true : undefined);
  send("press ctrl+j");
  await wait(async () => await ask("logs", "!document.getElementById('task-detail').hasAttribute('data-hidden') && document.querySelector('#task-detail .ask') === null") ? true : undefined);
  assert.equal(await ask("logs", "document.querySelectorAll('#task-detail .requests .request').length"), 2, "a reopened task page shows requests filed since it was last opened");
  send("press ctrl+n");
  await wait(async () => await ask("logs", "document.querySelector('#task-detail .conversation .opens[data-on]') !== null") ? true : undefined);
  assert.equal(await ask("logs", "document.getElementById('open-key').textContent"), "open");
  assert.match(String(await ask("logs", "document.querySelector('#task-detail .conversation .more').textContent")), /second/);
  assert.equal(await ask("logs", "document.querySelector('#task-detail .conversation .opens')?.textContent ?? null"), "open");
  assert.equal(await ask("logs", "document.querySelectorAll('#task-detail .conversation .opens').length"), 1);
  send("press ctrl+n");
  await wait(async () => await ask("logs", "document.querySelector('#task-detail .conversation .details-toggle').hasAttribute('data-on')") ? true : undefined);
  assert.equal(await ask("logs", "document.querySelector('#task-detail .conversation .more').hasAttribute('data-hidden')"), true, "moving the selection does not reveal paths");
  send("press enter");
  await wait(async () => await ask("logs", "document.querySelector('#task-detail .details-toggle').getAttribute('aria-expanded') === 'true'") ? true : undefined);
  send("press ctrl+n");
  await wait(async () => await ask("logs", "document.querySelectorAll('#task-detail .conversation')[1]?.querySelector('.details-toggle[data-on]') != null") ? true : undefined);
  assert.equal(await ask("logs", "document.getElementById('open-key').textContent"), "show details");
  assert.match(String(await ask("logs", "document.querySelectorAll('#task-detail .conversation .more')[1].textContent")), /first/);
  assert.equal(await ask("logs", "document.getElementById('task-detail').querySelectorAll('script').length"), 0);
  assert.equal((await state()).showing, originalScreen, "task detail does not answer or replace the live request");
  assert.deepEqual(await ask("logs", "passe.tasks.read('unrelated-request')"), { drawn: false, why: "that request does not belong to this task." });
  const bounds = await ask("logs", "(()=>{const e=document.getElementById('task-detail');return {height:e.clientHeight,scroll:e.scrollHeight}})()") as { height: number; scroll: number };
  assert.ok(bounds.height > 0 && bounds.scroll >= bounds.height);
  send("esc");
  await wait(async () => await ask("logs", "document.getElementById('task-detail').hasAttribute('data-hidden')") ? true : undefined);
  assert.equal((await state()).browsing, true);
  send("esc");
  await until(value => value.paletting && !value.browsing);
  send("run tasks");
  await until(value => value.browsing && !value.paletting);
  await wait(async () => await ask("logs", "document.getElementById('task-detail').hasAttribute('data-hidden')") ? true : undefined);
  send("press ctrl+j");
  await wait(async () => await ask("logs", "document.querySelector('#task-detail .task-reopen')?.hasAttribute('data-on') ?? false") ? true : undefined);
  assert.equal(await ask("logs", "document.querySelectorAll('#task-detail .requests .request').length"), 2, "reopening Tasks refreshes the request listing");
  send("press ctrl+n");
  await wait(async () => await ask("logs", "document.querySelector('#task-detail .conversation .opens[data-on]') !== null") ? true : undefined);
  assert.equal(await ask("logs", "document.getElementById('open-key').textContent"), "open");
  send("press enter");
  await until(value => !value.browsing);
  await wait(() => errors.includes("is not a worktree path under") ? true : undefined);
  const attention = () => ask("tracker", "Array.from(document.querySelectorAll('.activity-item.attention .activity-title, .activity-item.attention .activity-member-title')).map(e=>e.textContent)") as Promise<string[]>;
  await wait(async () => (await attention())?.includes("It was not opened") ? true : undefined);
  assert.equal((await state()).acting, false, "a failure opens no card");
  send("run tasks");
  await until(value => value.browsing && !value.paletting);
  await wait(async () => await ask("logs", "document.getElementById('task-detail').hasAttribute('data-hidden')") ? true : undefined);
  send("press ctrl+j");
  await wait(async () => await ask("logs", "document.querySelector('#task-detail .task-reopen')?.hasAttribute('data-on') ?? false") ? true : undefined);
  send("press enter");
  await wait(async () => await ask("logs", "document.querySelector('#task-detail .ask .choice[data-on]') !== null") ? true : undefined);
  send("press enter");
  await until(value => !value.browsing);
  await wait(() => errors.split("is not a worktree path under").length > 2 ? true : undefined);
  await wait(async () => (await attention())?.includes("It was not reopened") ? true : undefined);
  assert.ok((await attention()).includes("2 failures"), "the two failures share one Activity item");
  await wait(async () => {
    const said = await ask("tracker", "document.querySelector('.activity-item.attention .activity-detail')?.textContent ?? null");
    return typeof said === "string" && said.includes("is not a worktree path under") ? true : undefined;
  });
  const scheduled = park.ask({ agent: "pi", sessionId: "second", cwd: tree, worktree: "scheduled-tree", pid: 1, mode: "park", wake: { at: Date.now() + 3_600_000 } });
  park.noted(scheduled.key, "Original handoff note.");
  park.settled(scheduled.key);
  send("run tasks");
  await until(value => value.browsing);
  await wait(async () => await ask("logs", "document.getElementById('list').children.length") === 1 ? true : undefined);
  send("press ctrl+j");
  await wait(async () => await ask("logs", "document.querySelector('.task-head + .task-schedule button[data-on]')?.textContent === 'Wake now'") ? true : undefined);
  assert.match(String(await ask("logs", "document.querySelector('.task-schedule .schedule-label').textContent")), /^wake at .+ \d\d:\d\d$/);
  assert.equal(await ask("logs", "document.getElementById('open-key').textContent"), "Wake now");
  assert.equal(await ask("logs", "document.querySelector('.conversation .opens') === null"), true);
  assert.equal(await ask("logs", "document.querySelector('#task-detail .task-reopen') === null"), true);
  assert.equal(await ask("logs", "document.querySelector('#task-detail .conversation .state').textContent"), "scheduled");
  assert.equal(await ask("logs", "(async () => (await passe.tasks.wake('claude', 'second')).ok)()"), false, "the same ID on a different harness is not this conversation");
  park.unschedule(scheduled.key);
  send("press enter");
  await wait(async () => await ask("logs", "document.getElementById('trouble').textContent.includes('not available to wake')") ? true : undefined);
  assert.equal((await state()).browsing, true, "a stale row does not launch a new conversation");
  await ask("logs", "document.getElementById('refresh').click(); true");
  await wait(async () => await ask("logs", "document.querySelector('.task-reopen[data-on]') !== null") ? true : undefined);
  assert.equal(await ask("logs", "document.querySelector('.task-schedule') === null"), true);
  park.scheduleOn(scheduled.key, { command: "false", waitingOn: "CI on the release branch" });
  await ask("logs", "document.getElementById('refresh').click(); true");
  await wait(async () => await ask("logs", "document.querySelector('.task-schedule .schedule-label')?.textContent === 'Waiting for CI on the release branch'") ? true : undefined);
  assert.equal(await ask("logs", "(async () => (await passe.tasks.park('claude', 'second')).ok)()"), false);
  send("press ctrl+n");
  await wait(async () => await ask("logs", "document.querySelector('.task-schedule button[data-on]')?.textContent === 'Park it'") ? true : undefined);
  send("press enter");
  await wait(async () => await ask("logs", "document.querySelector('#task-detail .conversation .state')?.textContent === 'parked'") ? true : undefined);
  assert.equal((await state()).browsing, true);
  assert.equal(await ask("logs", "document.querySelector('.task-schedule') === null"), true);
  assert.equal(park.read(scheduled.key)?.wake, undefined);
  assert.equal(park.noteText(scheduled.key), "Original handoff note.");
  park.scheduleOn(scheduled.key, { at: Date.now() + 60_000 });
  await ask("logs", "document.getElementById('refresh').click(); true");
  await wait(async () => await ask("logs", "document.querySelector('.task-schedule button[data-on]')?.textContent === 'Wake now'") ? true : undefined);
  await ask("logs", "document.querySelector('.task-schedule button').click(); true");
  await until(value => !value.browsing);
  await wait(async () => (await attention())?.includes("It was not woken") ? true : undefined);
  assert.ok(park.read(scheduled.key)?.wake, "the missing worktree prevents launch and keeps the schedule");
  assert.doesNotMatch(errors, /uncaughtException|unhandledRejection/);
  console.log("real Electron task history: palette key, original request, two harnesses, removed worktree, conversation/header reopen actions, read-only content, scoped actions, Escape navigation and per-open request refresh passed");
} finally {
  if (child.exitCode === null) {
    send("quit");
    await Promise.race([new Promise(resolve => child.once("exit", resolve)), new Promise(resolve => setTimeout(resolve, 3000))]);
    if (child.exitCode === null) child.kill("SIGKILL");
  }
  rmSync(home, { recursive: true, force: true });
}
