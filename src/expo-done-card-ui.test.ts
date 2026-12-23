import "./fixture-catalog.ts";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { seedModels } from "./fixture-models.ts";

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
seedModels(join(home, "task"));
const { roundDir } = await import("./paths.ts");

const round = roundDir("20261216-142841-proj-7206-remove-the-legacy-api");
const tree = join(home, "expo-tree");
const sessionId = randomUUID();
mkdirSync(round, { recursive: true });
mkdirSync(tree);
writeFileSync(join(round, "accepted.md"), "# PROJ-7206 Remove the legacy API\n\nMove the ticket once it is live.\n");
writeFileSync(join(round, "expo.json"), JSON.stringify({ pid: process.pid, sessionId, started: Date.now(), cwd: tree, agent: "claude" }) + "\n");

const electron = createRequire(import.meta.url)("electron") as string;
const child = spawn(electron, ["dist/passe.cjs"], {
  env: { ...process.env, HOME: home, RELAY_QUEUE_DIR: queue, ...(process.env.PASSE_VISIBLE_CARD ? { PASSE_ROUND: "1", PASSE_STEAL: "1" } : { PASSE_HEADLESS: "1" }), RELAY_BIN: "" },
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
    env: { ...inherited, HOME: home, RELAY_QUEUE_DIR: queue, RELAY_BIN: "/nonexistent/relay", PASSE_TASK_ROUND: round },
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
  await wait(async () => String(await doc("window.relayText?.() ?? \"\"")).includes(reason), "the card's text");
  assert.deepEqual(await card('Array.from(document.querySelectorAll("#buttons button .label"), b => b.textContent)'), ["Done", "Not yet"]);
}

const toggleRecent = () => ask("tracker", `(document.querySelector('[data-activity-control="history"]').click(), true)`);
const finishedInRecent = async () => {
  await toggleRecent();
  const finished = await ask("tracker", 'Array.from(document.querySelectorAll(".activity-item.success"), e => e.textContent)') as string[];
  await toggleRecent();
  return finished;
};

try {
  const doubt = "The delivery log says PROJ-7206 shipped on 9 December, so no session needs to take it.";
  const question = "Then the ticket should be moved to won't do?";
  const first = expoDone(doubt);
  await cardShowing(doubt);
  assert.equal(await doc('!!document.querySelector("body > footer #accept") && !document.querySelector("body > header, .cm-lineNumbers")'), true);
  assert.equal(await doc('document.body.hasAttribute("data-standalone")'), true);
  const mode = () => doc('document.querySelector("#mode")?.textContent');
  const press = (key: string) => doc(`document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: ${JSON.stringify(key)}, bubbles: true, cancelable: true }))`);
  assert.equal(await mode(), "NORMAL");
  await wait(async () => await doc('document.hasFocus() && document.activeElement?.classList.contains("cm-content")') === true, "editor focus after card navigation");
  if (process.env.PASSE_VISIBLE_CARD) {
    await doc('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))');
    assert.equal(await doc('document.hasFocus() && document.activeElement?.classList.contains("cm-content")'), true);
    child.stdin.write("press o\n");
  } else await press("o");
  await wait(async () => await mode() === "INSERT", "o to open a line without clicking the editor");
  assert.equal(await doc(`document.execCommand("insertText", false, ${JSON.stringify(question)})`), true);
  await wait(async () => String(await doc("window.relayText()")).includes(question), "the edit in the card's text");
  if (process.env.PASSE_VISIBLE_CARD) child.stdin.write("esc\n");
  else await press("Escape");
  await wait(async () => await mode() === "NORMAL", "Escape to return to normal mode");
  await card('(Array.from(document.querySelectorAll("#buttons button")).find(b => b.querySelector(".label")?.textContent === "Not yet").click(), true)');
  const asked = await first.exit;
  assert.equal(asked.code, 0, asked.complaint);
  assert.match(asked.said, /^--- .*-asks\/.*\.md$/m, "the card answers with the diff of the user's edits");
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
  writeFileSync(join(home, "task", "passe.json"), JSON.stringify({ cardKeymap: "standard" }));
  const second = expoDone(answer);
  await cardShowing(answer);
  assert.equal(await doc('getComputedStyle(document.getElementById("mode")).display'), "none", "the next card uses the standard keymap when configured");
  assert.equal(inRound("expo-feedback"), false, "a fresh card clears the earlier feedback");
  assert.equal(inRound("ended.md"), false, "showing a second card does not end the round");
  await card('(document.querySelector("#buttons [data-tone=primary]").click(), true)');
  const confirmed = await second.exit;
  assert.equal(confirmed.code, 0, confirmed.complaint);
  assert.doesNotMatch(confirmed.said, /closed without confirmation/);
  assert.doesNotMatch(confirmed.said, /^[-+]{3} /m);
  assert.ok(readFileSync(join(round, "ended.md"), "utf8").startsWith(`# The expo ended the task\n\n${answer}\n`));
  assert.equal((await finishedInRecent()).some(text => text.includes("The expo ended the task")), false, "no expo success in Recent");
  const live = await ask("tracker", 'Array.from(document.querySelectorAll(".activity-item.success"), e => e.textContent)') as string[];
  assert.equal(live.some(text => text.includes("The expo ended the task")), false, "an ended expo leaves no success in live Activity");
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
