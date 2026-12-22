import "./fixture-workflow-host.ts";
import "./fixture-catalog.ts";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { seedModels } from "./fixture-models.ts";

if (process.platform !== "darwin" && !process.env.DISPLAY) {
  console.log("SKIP Done card dropped reply: Electron needs a display");
  process.exit(0);
}
const installed = join(homedir(), ".local/bin/passe-session-host");
if (!existsSync(installed) && !process.env.CI) {
  console.log("SKIP Done card dropped reply: install the pinned session host first");
  process.exit(0);
}
const realHost = realpathSync(installed);

execFileSync(process.execPath, ["build.mjs"], { stdio: "pipe" });
const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-done-dropped-")));
const queue = join(home, "queue");
process.env.HOME = home;
process.env.RELAY_QUEUE_DIR = queue;
mkdirSync(queue);
const { installPlugins } = await import("./plugin-install.ts");
installPlugins(join(process.cwd(), "plugins"), ["workflows", "session-host"]);
const { scan } = await import("./line.ts");
const { openSession } = await import("./lifecycle.ts");
const { archiveMessage } = await import("./archive.ts");
const { binned } = await import("./archived.ts");
const { all: archivedRecords } = await import("./archived.ts");
const { allRecords } = await import("./session-record.ts");
const W = await import("../plugins/workflows/workflow-run.ts");
const { snapshot } = await import("../plugins/workflows/workflow.ts");
const { inspectHost, stopHost } = await import("./session-host.ts");
const { roundDir, taskHome } = await import("./paths.ts");
mkdirSync(taskHome(), { recursive: true });
seedModels(taskHome());

const kept = "archive-kept";
const bin = join(home, ".local/bin");
mkdirSync(bin, { recursive: true });
const dropped = join(home, "dropped-requests.jsonl");
const proxy = join(home, "host-proxy.mjs");
writeFileSync(proxy, `import { spawn } from "node:child_process";
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";
const host = spawn(${JSON.stringify(realHost)}, process.argv.slice(2), { stdio: ["pipe", "pipe", "inherit"] });
const drops = new Set();
createInterface({ input: process.stdin }).on("line", line => {
  try {
    const frame = JSON.parse(line);
    if (frame.op === "message" && String(frame.args?.text).startsWith("This session is being")) {
      appendFileSync(${JSON.stringify(dropped)}, line + "\\n");
      drops.add(frame.request);
    }
  } catch {}
  host.stdin.write(line + "\\n");
}).on("close", () => host.stdin.end());
createInterface({ input: host.stdout }).on("line", line => {
  try {
    const frame = JSON.parse(line);
    if (drops.has(frame.request)) {
      drops.delete(frame.request);
      process.stdout.write(JSON.stringify({ request: frame.request, error: "Connection closed; operation outcome unknown", uncertain: true }) + "\\n");
      return;
    }
  } catch {}
  process.stdout.write(line + "\\n");
});
host.on("exit", code => process.exit(code ?? 1));
process.on("SIGTERM", () => { host.kill(); process.exit(0); });
`);
writeFileSync(join(bin, "passe-session-host"), `#!/bin/sh
if [ "$1" = attach ]; then exec ${JSON.stringify(process.execPath)} ${JSON.stringify(proxy)} "$@"; fi
exec ${JSON.stringify(realHost)} "$@"
`, { mode: 0o755 });
writeFileSync(join(bin, "claude"), `#!${process.execPath}
const fs = require('node:fs');
const path = require('node:path');
const id = process.argv[process.argv.indexOf(process.argv.includes('--resume') ? '--resume' : '--session-id') + 1];
const dir = process.env.PASSE_SESSION_DIR;
const transcript = path.join(${JSON.stringify(home)}, 'projects', process.cwd().replace(/[^A-Za-z0-9-]/g, '-'), id + '.jsonl');
fs.mkdirSync(path.dirname(transcript), { recursive: true });
fs.appendFileSync(transcript, JSON.stringify({ message: { role: 'user', content: process.argv.at(-1) } }) + '\\n');
process.stdin.setRawMode(true);
process.stdout.write('\\x1b[?1049h\\x1b[?2004hCHILD=' + process.pid + '\\r\\n');
let pasted = '';
process.stdin.on('data', data => {
  fs.appendFileSync(path.join(dir, 'input.bin'), data);
  process.stdout.write('INPUT=' + data.toString() + '\\r\\n');
  pasted += data.toString();
  const end = pasted.indexOf('\\x1b[201~');
  if (end < 0) return;
  const text = pasted.slice(pasted.indexOf('\\x1b[200~') + 6, end);
  pasted = pasted.slice(end + 6);
  if (path.basename(process.cwd()) === ${JSON.stringify(kept)}) fs.appendFileSync(transcript, JSON.stringify({ message: { role: 'user', content: text } }) + '\\n');
});
setTimeout(async () => {
  const { writeReport } = await import(${JSON.stringify(new URL("../agent/hooks/session-report.mjs", import.meta.url).href)});
  writeReport(dir, { pid: process.pid, harnessId: id, transcript, activity: 'idle', ended: false });
}, 350);
`, { mode: 0o755 });

const history = join(home, "done-history.jsonl");
const plugin = join(taskHome(), "plugins", "done-recorder");
mkdirSync(plugin, { recursive: true });
writeFileSync(join(plugin, "package.json"), JSON.stringify({ type: "module" }));
writeFileSync(join(plugin, "index.ts"), `import { appendFileSync, existsSync, readFileSync } from "node:fs";
const file = ${JSON.stringify(history)};
export const doneHistory = {
  list: () => existsSync(file) ? readFileSync(file, "utf8").trim().split("\\n").filter(Boolean).map(line => JSON.parse(line)) : [],
  record: (event) => appendFileSync(file, JSON.stringify({ id: event.session.sessionId, name: event.session.worktree, task: event.task, doneAt: event.doneAt }) + "\\n"),
};
`);
const completions = () => existsSync(history) ? readFileSync(history, "utf8").trim().split("\n").filter(Boolean) : [];

const repo = join(home, "repo");
const tree = join(home, "close-binned");
const keptTree = join(home, kept);
const git = (...args: string[]) => execFileSync("git", ["-C", repo, ...args], { stdio: "pipe" });
mkdirSync(repo);
git("init", "-b", "main");
git("-c", "user.name=fixture", "-c", "user.email=fixture@localhost", "commit", "--allow-empty", "-m", "seed");
git("worktree", "add", "--detach", tree, "HEAD");
git("worktree", "add", "-b", kept, keptTree, "HEAD");

const io = {
  backend: () => "session-host", validate: (path: string) => path, sessions: () => scan().sessions,
  tmux: () => assert.fail("host routed through tmux"), received: () => assert.fail("unexpected delivery receipt"),
  cont: () => assert.fail("host signalled by saved pid"), inPane: () => "running", sleep: () => pause(50), timeout: 10_000,
} as unknown as Parameters<typeof openSession>[1];
async function open(cwd: string) {
  const opened = await openSession({ cwd, agent: "claude" }, io);
  assert.ok(opened.ok, JSON.stringify(opened));
  const session = opened.session;
  const address = session.address!;
  return { session, address, run: address.split("/").at(-1)!, input: join(taskHome(), "sessions", session.recordId!, "input.bin") };
}
const closing = await open(tree);
const keeping = await open(keptTree);
const row = closing.session;
const { address, input } = closing;
const flows = join(home, "flows");
mkdirSync(flows);
writeFileSync(join(flows, "kept.yaml"), "keepsHistory: true\nphases:\n  - name: only\n    agent: claude\n    model: opus\n    effort: medium\n    instruction: Do the task.\n");
const round = roundDir("20261217-120000-archive-kept");
mkdirSync(round, { recursive: true });
writeFileSync(join(round, "accepted.md"), "keep the history\n");
const workflow = W.create(round, join(home, "kept-log"), snapshot("kept", flows));
workflow.owner = W.identity(keeping.session);
workflow.status = "completed";
W.persist(workflow);
const closePaste = `\x1b[200~${archiveMessage(true)}\x1b[201~\r`;
const archivePaste = `\x1b[200~${archiveMessage(false)}\x1b[201~\r`;
const droppedCount = () => existsSync(dropped) ? readFileSync(dropped, "utf8").trim().split("\n").filter(Boolean).length : 0;

const electron = createRequire(import.meta.url)("electron") as string;
const child = spawn(electron, ["dist/passe.cjs"], {
  env: { ...process.env, HOME: home, RELAY_QUEUE_DIR: queue, PASSE_HEADLESS: "1", RELAY_BIN: "" },
  stdio: ["pipe", "pipe", "pipe"],
});
let output = "";
let errors = "";
child.stdout.setEncoding("utf8").on("data", chunk => { output += chunk; });
child.stderr.setEncoding("utf8").on("data", chunk => { errors += chunk; });
async function wait(read: () => boolean | Promise<boolean>, what: string, ms = 30_000) {
  const end = Date.now() + ms;
  while (Date.now() < end && child.exitCode === null) {
    if (await read()) return;
    await pause(50);
  }
  assert.fail(`${what} did not happen. ${output.slice(-1500)}\n${errors.slice(-3000)}`);
}
async function ask(view: string, js: string): Promise<unknown> {
  const at = output.length;
  const prefix = `ASK ${view} `;
  child.stdin.write(`ask ${view} ${js}\n`);
  await wait(() => output.slice(at).split("\n").some(line => line.startsWith(prefix)), `an answer from ${view}`);
  return JSON.parse(output.slice(at).split("\n").find(line => line.startsWith(prefix))!.slice(prefix.length));
}
const toggleRecent = () => ask("tracker", `(document.querySelector('[data-activity-control="history"]').click(), true)`);
const finishedInRecent = async () => {
  await toggleRecent();
  const finished = await ask("tracker", 'Array.from(document.querySelectorAll(".activity-item.success"), e => e.textContent)') as string[];
  await toggleRecent();
  return finished;
};
const activity = async (state: string) => await ask("tracker", `Array.from(document.querySelectorAll(".activity-item.${state}"), e => e.textContent)`) as string[];

function asSession(on: { run: string; address: string }, ...args: string[]) {
  const { PASSE_SESSION: _session, PASSE_SESSION_DIR: _dir, RELAY_SESSION: _relay, TMUX: _tmux, TMUX_PANE: _pane, ...inherited } = process.env;
  const cli = spawn("bin/passe", args, {
    env: { ...inherited, HOME: home, RELAY_QUEUE_DIR: queue, RELAY_BIN: "/nonexistent/relay", SESSION_HOST_RUN: on.run, PASSE_HOST_ADDRESS: on.address },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let said = "";
  cli.stdout.setEncoding("utf8").on("data", chunk => { said += chunk; });
  cli.stderr.setEncoding("utf8").on("data", chunk => { said += chunk; });
  return once(cli, "close").then(([code]) => ({ code: code as number | null, said }));
}

function cardOf(sessionId: string): string | undefined {
  const dir = join(taskHome(), "cards");
  if (!existsSync(dir)) return undefined;
  return readdirSync(dir).find(name => {
    try { return String(JSON.parse(readFileSync(join(dir, name), "utf8")).file).includes(sessionId); } catch { return false; }
  });
}
async function clickDone(on: { run: string; address: string; session: { sessionId: string } }) {
  const reason = join(home, `done-${on.run}.md`);
  writeFileSync(reason, "The change landed and CI is green.\n");
  const cli = asSession(on, "task", "done", "--message", reason);
  await wait(async () => {
    const name = cardOf(on.session.sessionId);
    return !!name && String(await ask("doc", "location.search")).includes(name);
  }, "this request's card on screen");
  await wait(async () => await ask("askCard", 'document.getElementById("heading")?.textContent ?? ""') === "Task done?", "the Done card");
  await wait(async () => await ask("askCard", '(() => { const b = document.querySelector("#buttons [data-tone=primary]"); return !!b && !b.disabled; })()') === true, "an enabled Done button");
  const before = droppedCount();
  await ask("askCard", '(document.querySelector("#buttons [data-tone=primary]").click(), true)');
  await wait(() => droppedCount() > before, "the dropped reply to the Done card's request");
  return cli;
}
async function writeNote(on: { run: string; address: string }) {
  const note = join(home, `note-${on.run}.md`);
  writeFileSync(note, "Done: the change landed.\n");
  const archived = await asSession(on, "archive", "--message", note);
  assert.equal(archived.code, 0, archived.said);
}
const about = (target: string, texts: string[]) => texts.filter(text => text.includes(target));

try {
  const keptCli = await clickDone(keeping);
  await wait(() => existsSync(keeping.input) && readFileSync(keeping.input, "utf8") === archivePaste, "the archive paste in the kept session");
  await wait(async () => about(kept, await activity("running")).some(text => text.includes("received the request")), "Activity showing the request arrived");
  const watchedUntil = Date.now() + 2_000;
  while (Date.now() < watchedUntil) {
    assert.deepEqual(about(kept, await activity("attention")), [], "no Fix while the transcript shows the request and the note is pending");
    await pause(200);
  }
  await Promise.race([keptCli, pause(20_000, undefined, { ref: false })]);
  assert.deepEqual(completions(), [], "no Done history before the note arrives");
  assert.equal(inspectHost(keeping.address).phase, "ready", "the session stays open until its note arrives");
  console.log("ok   a lost reply to an archive request the session received shows progress without Fix");

  await writeNote(keeping);
  await wait(() => archivedRecords().some(one => one.sessionId === keeping.session.sessionId), "the archived session");
  await wait(() => completions().length > 0, "the Done history entry for the archive");
  await wait(async () => about(kept, await finishedInRecent()).some(text => text.includes("Ending the task")), "Recent success for the archive");
  assert.deepEqual(about(kept, await activity("success")), [], "the archive leaves no success in live Activity");
  await pause(3_000);
  const keptRecords = archivedRecords().filter(one => one.sessionId === keeping.session.sessionId);
  assert.equal(keptRecords.length, 1, "the session is archived once");
  assert.equal(binned().some(one => one.sessionId === keeping.session.sessionId), false, "a workflow that keeps history archives instead of binning");
  assert.equal(readFileSync(keeping.input, "utf8"), archivePaste, "no second paste and no handoff message reach the session");
  assert.equal(completions().length, 1, "exactly one Done history entry");
  assert.equal(JSON.parse(completions()[0]!).id, keeping.session.sessionId);
  assert.equal(inspectHost(keeping.address).phase, "ended");
  assert.deepEqual(about(kept, [...await activity("attention"), ...await activity("running")]), [], "Activity no longer waits for the archive");
  console.log("ok   the late note archives the session once with one Done entry that matches Activity");

  const cli = await clickDone(closing);
  await wait(() => existsSync(input) && readFileSync(input, "utf8") === closePaste, "the close paste in the session");
  await wait(async () => about("close-binned", await activity("running")).some(text => text.includes("Checking the session's transcript")), "Activity checking the transcript");
  await wait(async () => about("close-binned", await activity("attention")).some(text => text.includes("Waiting for the handoff note") && text.includes("not in the session's transcript")), "Activity offering Fix once the transcript lacks the request", 45_000);
  await Promise.race([cli, pause(20_000, undefined, { ref: false })]);
  assert.equal(completions().length, 1, "no Done history before the session closes");
  assert.equal(inspectHost(address).phase, "ready", "the session stays open until its note arrives");
  console.log("ok   a lost reply to a close paste the transcript does not show stays actionable");

  await writeNote(closing);
  await wait(() => binned().some(one => one.sessionId === row.sessionId), "the worktree in the bin");
  await wait(() => completions().length > 1, "the Done history entry for the close");
  await wait(async () => about("close-binned", await finishedInRecent()).some(text => text.includes("Ending the task")), "Recent success for the close");
  assert.deepEqual(about("close-binned", await activity("success")), [], "the close leaves no success in live Activity");
  await pause(3_000);
  assert.equal(binned().filter(one => one.sessionId === row.sessionId).length, 1, "the session is closed once");
  assert.equal(readFileSync(input, "utf8"), closePaste, "no second paste and no handoff message reach the session");
  assert.equal(allRecords().length, 2, "no successor session was started");
  assert.equal(completions().length, 2, "one Done history entry per task");
  assert.equal(JSON.parse(completions()[1]!).id, row.sessionId);
  assert.equal(existsSync(tree), false);
  assert.equal(inspectHost(address).phase, "ended");
  assert.equal(about("close-binned", await activity("attention")).some(text => text.includes("Waiting for the handoff note") || text.includes("The task was not ended")), false, "Activity no longer waits");
  console.log("ok   the late note closes the session once, starts no handoff, and writes one Done entry that matches Activity");
} finally {
  child.stdin.end("quit\n");
  if (child.exitCode === null) await Promise.race([once(child, "exit"), pause(3000, undefined, { ref: false })]);
  if (child.exitCode === null) child.kill();
  for (const one of [address, keeping.address]) {
    try { if (inspectHost(one).phase !== "ended") stopHost(one); } catch {}
  }
  rmSync(home, { recursive: true, force: true });
}
