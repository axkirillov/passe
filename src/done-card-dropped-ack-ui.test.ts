import "./fixture-catalog.ts";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { standInRelay } from "./fixture-relay.ts";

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
const { scan } = await import("./line.ts");
const { openSession } = await import("./lifecycle.ts");
const { archiveMessage } = await import("./archive.ts");
const { binned } = await import("./archived.ts");
const { allRecords } = await import("./session-record.ts");
const { inspectHost, stopHost } = await import("./session-host.ts");
const { taskHome } = await import("./paths.ts");
mkdirSync(taskHome(), { recursive: true });
copyFileSync("models.example.json", join(taskHome(), "models.json"));

const bin = join(home, ".local/bin");
mkdirSync(bin, { recursive: true });
const dropped = join(home, "dropped-request.json");
const proxy = join(home, "host-proxy.mjs");
writeFileSync(proxy, `import { spawn } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
const host = spawn(${JSON.stringify(realHost)}, process.argv.slice(2), { stdio: ["pipe", "pipe", "inherit"] });
let drop;
createInterface({ input: process.stdin }).on("line", line => {
  try {
    const frame = JSON.parse(line);
    if (frame.op === "message" && String(frame.args?.text).startsWith("This session is being") && !existsSync(${JSON.stringify(dropped)})) {
      writeFileSync(${JSON.stringify(dropped)}, line);
      drop = frame.request;
    }
  } catch {}
  host.stdin.write(line + "\\n");
}).on("close", () => host.stdin.end());
createInterface({ input: host.stdout }).on("line", line => {
  try {
    const frame = JSON.parse(line);
    if (drop !== undefined && frame.request === drop) {
      drop = undefined;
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
process.stdin.on('data', data => {
  fs.appendFileSync(path.join(dir, 'input.bin'), data);
  process.stdout.write('INPUT=' + data.toString() + '\\r\\n');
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
const tree = join(home, "work");
const git = (...args: string[]) => execFileSync("git", ["-C", repo, ...args], { stdio: "pipe" });
mkdirSync(repo);
git("init", "-b", "main");
git("-c", "user.name=fixture", "-c", "user.email=fixture@localhost", "commit", "--allow-empty", "-m", "seed");
git("worktree", "add", "--detach", tree, "HEAD");

const io = {
  backend: () => "session-host", validate: (path: string) => path, sessions: () => scan().sessions,
  tmux: () => assert.fail("host routed through tmux"), received: () => assert.fail("unexpected delivery receipt"),
  cont: () => assert.fail("host signalled by saved pid"), inPane: () => "running", sleep: () => pause(50), timeout: 10_000,
} as unknown as Parameters<typeof openSession>[1];
const opened = await openSession({ cwd: tree, agent: "claude" }, io);
assert.ok(opened.ok, JSON.stringify(opened));
const row = opened.session;
const address = row.address!;
const run = address.split("/").at(-1)!;
const input = join(taskHome(), "sessions", row.recordId!, "input.bin");
const closePaste = `\x1b[200~${archiveMessage(true)}\x1b[201~\r`;
const relay = standInRelay(home);

const electron = createRequire(import.meta.url)("electron") as string;
const child = spawn(electron, ["dist/passe.cjs"], {
  env: { ...process.env, HOME: home, RELAY_QUEUE_DIR: queue, PASSE_HEADLESS: "1", RELAY_BIN: "" },
  stdio: ["pipe", "pipe", "pipe"],
});
let output = "";
let errors = "";
child.stdout.setEncoding("utf8").on("data", chunk => { output += chunk; });
child.stderr.setEncoding("utf8").on("data", chunk => { errors += chunk; });
async function wait(read: () => boolean | Promise<boolean>, what: string) {
  const end = Date.now() + 30_000;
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
const activity = async (state: string) => await ask("tracker", `Array.from(document.querySelectorAll(".activity-item.${state}"), e => e.textContent)`) as string[];

function asSession(...args: string[]) {
  const { PASSE_SESSION: _session, PASSE_SESSION_DIR: _dir, RELAY_SESSION: _relay, TMUX: _tmux, TMUX_PANE: _pane, ...inherited } = process.env;
  const cli = spawn("bin/passe", args, {
    env: { ...inherited, HOME: home, RELAY_QUEUE_DIR: queue, RELAY_BIN: relay, SESSION_HOST_RUN: run, PASSE_HOST_ADDRESS: address },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let said = "";
  cli.stdout.setEncoding("utf8").on("data", chunk => { said += chunk; });
  cli.stderr.setEncoding("utf8").on("data", chunk => { said += chunk; });
  return once(cli, "close").then(([code]) => ({ code: code as number | null, said }));
}

try {
  const reason = join(home, "done.md");
  writeFileSync(reason, "The change landed and CI is green.\n");
  const cli = asSession("task", "done", "--message", reason);
  await wait(async () => await ask("askCard", 'document.getElementById("heading")?.textContent ?? ""') === "Task done?", "the Done card");
  await wait(async () => await ask("askCard", '(() => { const b = document.querySelector("#buttons [data-tone=primary]"); return !!b && !b.disabled; })()') === true, "an enabled Done button");
  await ask("askCard", '(document.querySelector("#buttons [data-tone=primary]").click(), true)');
  await wait(() => existsSync(dropped), "the dropped reply to the close paste");
  await wait(async () => (await activity("attention")).some(text => text.includes("Waiting for the handoff note")), "Activity waiting for the handoff note");
  await wait(() => existsSync(input) && readFileSync(input, "utf8") === closePaste, "the close paste in the session");
  await Promise.race([cli, pause(20_000, undefined, { ref: false })]);
  assert.deepEqual(completions(), [], "no Done history before the session closes");
  assert.equal(inspectHost(address).phase, "ready", "the session stays open until its note arrives");
  console.log("ok   a lost reply to the Done card's close paste leaves the task waiting for its handoff note");

  const note = join(home, "note.md");
  writeFileSync(note, "Done: the change landed.\n");
  const archived = await asSession("archive", "--message", note);
  assert.equal(archived.code, 0, archived.said);
  await wait(() => binned().some(one => one.sessionId === row.sessionId), "the worktree in the bin");
  await wait(() => completions().length > 0, "the Done history entry");
  await wait(async () => (await activity("success")).some(text => text.includes("Ending the task")), "Activity success");
  await pause(3_000);
  assert.equal(binned().filter(one => one.sessionId === row.sessionId).length, 1, "the session is closed once");
  assert.equal(readFileSync(input, "utf8"), closePaste, "no second paste and no handoff message reach the session");
  assert.equal(allRecords().length, 1, "no successor session was started");
  assert.equal(completions().length, 1, "exactly one Done history entry");
  assert.equal(JSON.parse(completions()[0]!).id, row.sessionId);
  assert.equal(existsSync(tree), false);
  assert.equal(inspectHost(address).phase, "ended");
  assert.equal((await activity("attention")).some(text => text.includes("Waiting for the handoff note") || text.includes("The task was not ended")), false, "Activity no longer waits");
  console.log("ok   the late note closes the session once, starts no handoff, and writes one Done entry that matches Activity");
} finally {
  child.stdin.end("quit\n");
  if (child.exitCode === null) await Promise.race([once(child, "exit"), pause(3000, undefined, { ref: false })]);
  if (child.exitCode === null) child.kill();
  try { if (inspectHost(address).phase !== "ended") stopHost(address); } catch {}
  rmSync(home, { recursive: true, force: true });
}
