import "./fixture-catalog.ts";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";

if (process.platform !== "darwin" && !process.env.DISPLAY) {
  console.log("SKIP expo Done card UI: Electron needs a display");
  process.exit(0);
}

execFileSync(process.execPath, ["build.mjs"], { stdio: "pipe" });
const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-expo-done-card-")));
const queue = join(home, "queue");
process.env.RELAY_QUEUE_DIR = queue;
mkdirSync(queue);
mkdirSync(join(home, "task"));
copyFileSync("models.example.json", join(home, "task", "models.json"));
const { roundDir } = await import("./paths.ts");

const round = roundDir("20261216-142841-proj-7206-remove-the-legacy-api");
const tree = join(home, "expo-tree");
const sessionId = randomUUID();
mkdirSync(round, { recursive: true });
mkdirSync(tree);
writeFileSync(join(round, "accepted.md"), "# PROJ-7206 Remove the legacy API\n\nMove the ticket once it is live.\n");
writeFileSync(join(round, "expo.json"), JSON.stringify({ pid: process.pid, sessionId, started: Date.now(), cwd: tree, agent: "claude" }) + "\n");

const relay = join(home, "relay.mjs");
writeFileSync(relay, `#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
const source = process.argv[2];
const original = readFileSync(source, "utf8");
const ticket = join(process.env.RELAY_QUEUE_DIR, Date.now() + "-" + process.pid + ".json");
const escaped = original.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
const page = '<textarea id="text">' + escaped + '</textarea><button id="accept" onclick="fetch(\\'/accept\\', { method: \\'POST\\', body: document.getElementById(\\'text\\').value })">Send</button>';
function unified(edited) {
  if (edited === original) return "";
  const dir = mkdtempSync(join(tmpdir(), "relay-diff-"));
  writeFileSync(join(dir, "before"), original);
  writeFileSync(join(dir, "after"), edited);
  try { return execFileSync("diff", ["-u", "-L", "a/answer.md", "-L", "b/answer.md", join(dir, "before"), join(dir, "after")], { encoding: "utf8" }); }
  catch (e) { return e.stdout; }
  finally { rmSync(dir, { recursive: true, force: true }); }
}
const server = createServer((request, response) => {
  if (request.method !== "POST") {
    response.writeHead(200, { "content-type": "text/html" });
    return response.end(page);
  }
  let edited = "";
  request.setEncoding("utf8").on("data", (chunk) => { edited += chunk; }).on("end", () => {
    response.end();
    rmSync(ticket, { force: true });
    process.stdout.write(unified(edited), () => process.exit(0));
  });
});
process.on("SIGTERM", () => { rmSync(ticket, { force: true }); process.exit(1); });
server.listen(0, "127.0.0.1", () => {
  writeFileSync(ticket, JSON.stringify({ pid: process.pid, since: Date.now(), url: "http://127.0.0.1:" + server.address().port + "/", source }));
});
`);
chmodSync(relay, 0o755);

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
  const end = Date.now() + 20_000;
  while (Date.now() < end && child.exitCode === null) {
    if (await read()) return;
    await pause(50);
  }
  assert.fail(`${what} did not happen. ${output.slice(-1500)}\n${errors}`);
}
async function ask(view: string, js: string): Promise<unknown> {
  const at = output.length;
  const prefix = `ASK ${view} `;
  child.stdin.write(`ask ${view} ${js}\n`);
  await wait(() => output.slice(at).split("\n").some(line => line.startsWith(prefix)), `an answer from ${view}`);
  return JSON.parse(output.slice(at).split("\n").find(line => line.startsWith(prefix))!.slice(prefix.length));
}
const card = (js: string) => ask("askCard", js);
const doc = (js: string) => ask("doc", js);
const inRound = (name: string) => existsSync(join(round, name));

function expoDone(reason: string) {
  const { PASSE_SESSION: _session, PASSE_SESSION_DIR: _dir, RELAY_SESSION: _relay, ...inherited } = process.env;
  const cli = spawn("bin/passe", ["expo", "done", "--reason", reason], {
    env: { ...inherited, HOME: home, RELAY_QUEUE_DIR: queue, RELAY_BIN: relay, PASSE_TASK_ROUND: round },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let said = "";
  let complaint = "";
  cli.stdout.setEncoding("utf8").on("data", chunk => { said += chunk; });
  cli.stderr.setEncoding("utf8").on("data", chunk => { complaint += chunk; });
  const exit = once(cli, "close").then(([code]) => ({ code: code as number | null, said, complaint }));
  return { exit, running: () => cli.exitCode === null };
}

async function cardShowing(reason: string) {
  await wait(async () => await card('document.getElementById("heading").textContent') === "Task done?", "the Done card");
  await wait(async () => String(await doc('document.getElementById("text")?.value ?? ""')).includes(reason), "the card's document");
  assert.deepEqual(await card('Array.from(document.querySelectorAll("#buttons button .label"), b => b.textContent)'), ["Done", "Not yet"]);
}

try {
  const doubt = "The delivery log says PROJ-7206 shipped on 9 December, so no session needs to take it.";
  const question = "Then the ticket should be moved to won't do?";
  const first = expoDone(doubt);
  await cardShowing(doubt);
  assert.equal(await doc(`(() => { const text = document.getElementById("text"); text.value += ${JSON.stringify(question + "\n")}; document.getElementById("accept").click(); return true; })()`), true);
  const asked = await first.exit;
  assert.equal(asked.code, 0, asked.complaint);
  assert.match(asked.said, /^--- a\/answer\.md$/m);
  assert.ok(asked.said.includes(`+${question}`), asked.said);
  assert.match(asked.said, /passe: The Done card closed without confirmation\./);
  assert.match(asked.said, /"not yet", route the task with passe start/);
  assert.match(asked.said, /question.*passe expo done --reason/);
  assert.match(asked.said, /A terminal answer cannot finish routing\./);
  assert.equal(readFileSync(join(round, "expo-feedback"), "utf8").trim(), sessionId);
  await pause(2_000);
  assert.equal(inRound("ended.md"), false, "an edited reply does not end the round");
  assert.equal(inRound("failed.md"), false, "a returned card does not fail the round while the expo runs");
  console.log("ok   a question on the Done card returns the diff and the routing instructions and keeps the round open");

  const answer = "It shipped and is live, so the ticket belongs in Done, not Won't Do. No session needs to take it.";
  const second = expoDone(answer);
  await cardShowing(answer);
  assert.equal(inRound("expo-feedback"), false, "a fresh card clears the earlier feedback");
  assert.equal(inRound("ended.md"), false, "showing a second card does not end the round");
  await card('(document.querySelector("#buttons [data-tone=primary]").click(), true)');
  const confirmed = await second.exit;
  assert.equal(confirmed.code, 0, confirmed.complaint);
  assert.doesNotMatch(confirmed.said, /closed without confirmation/);
  assert.doesNotMatch(confirmed.said, /^[-+]{3} /m);
  assert.ok(readFileSync(join(round, "ended.md"), "utf8").startsWith(`# The expo ended the task\n\n${answer}\n`));
  await wait(async () => (await ask("tracker", 'Array.from(document.querySelectorAll(".activity-item.success"), e => e.textContent)') as string[])
    .some(text => text.includes("The expo ended the task")), "the Activity note");
  await pause(2_000);
  assert.equal(inRound("failed.md"), false, "a confirmed round is never marked unrouted");
  assert.equal(inRound("expo-feedback"), false);
  assert.equal(first.running() || second.running(), false);
  console.log("ok   only confirming the second Done card ends the round, and no failed.md appears");
} finally {
  child.stdin.end("quit\n");
  if (child.exitCode === null) await Promise.race([once(child, "exit"), pause(3000, undefined, { ref: false })]);
  if (child.exitCode === null) child.kill();
  rmSync(home, { recursive: true, force: true });
}
