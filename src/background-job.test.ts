import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "passe-background-job-"));
const project = join(home, "worktrees", "example", "background-job");
const sessions = join(home, "pi-sessions", "--fixture--");
const queue = join(home, "queue");
const relayFile = join(home, "relay", "dist", "relay.js");
for (const dir of [project, sessions, queue, join(home, "relay", "dist")]) mkdirSync(dir, { recursive: true });
process.env.RELAY_QUEUE_DIR = queue;
const { installRequests } = await import("./fixture-requests.ts");
installRequests(process.env.RELAY_QUEUE_DIR);
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi", "tmux");

const tmux = join(home, "tmux");
const pane = `fixture:@1.%1\t${process.pid}\t${project}\t${Math.floor(Date.now() / 1000)}`;
writeFileSync(tmux, `#!/bin/sh\nprintf '%s\\n' '${pane}'\n`, { mode: 0o755 });
process.env.PASSE_TMUX = tmux;

const agentFile = join(home, "agent.cjs");
writeFileSync(agentFile, [
  'const { spawn } = require("node:child_process");',
  "let child;",
  "process.on('message', (message) => {",
  "  if (message.file) {",
  "    child = spawn(process.execPath, [message.file], { stdio: 'ignore' });",
  "    process.send(child.pid);",
  "  } else if (child) {",
  "    child.once('exit', () => process.send('stopped'));",
  "    child.kill();",
  "  }",
  "});",
  "process.on('exit', () => child?.kill());",
].join("\n"));
const jobFile = join(home, "job.cjs");
writeFileSync(jobFile, "setInterval(() => {}, 1000);\n");
writeFileSync(relayFile, "setInterval(() => {}, 1000);\n");
const agent = spawn(process.execPath, [agentFile], { argv0: "pi", cwd: project, stdio: ["ignore", "ignore", "ignore", "ipc"] });
if (!agent.pid) throw new Error("could not start fixture pi");

const transcript = join(sessions, "fixture.jsonl");
const sessionId = "11111111-1111-4111-8111-111111111111";
writeFileSync(transcript, [
  { type: "session", version: 3, id: sessionId, timestamp: new Date().toISOString(), cwd: project },
  { type: "message", id: "u", parentId: null, timestamp: new Date().toISOString(), message: { role: "user", content: "run it" } },
  { type: "message", id: "a", parentId: "u", timestamp: new Date().toISOString(), message: { role: "assistant", content: [{ type: "text", text: "waiting" }] } },
].map((entry) => JSON.stringify(entry)).join("\n") + "\n");

const { scan, plainText } = await import("./line.ts");
const { launchedInPane } = await import("./fixture-records.ts");
launchedInPane("fixture:@1.%1", project, "pi");
function row() {
  const line = scan();
  const found = line.sessions.find((session) => session.sessionId === sessionId);
  assert.ok(found, "fixture Pi appears in the line");
  return { found, line };
}
function send(message: object): Promise<unknown> {
  return new Promise((resolve) => {
    agent.once("message", resolve);
    agent.send(message);
  });
}

let childPid: number | undefined;
try {
  assert.deepEqual([row().found.status, row().found.bucket, row().found.detail], ["idle", "idle", "turn ended, nothing running"]);

  childPid = Number(await send({ file: jobFile }));
  const running = row();
  assert.deepEqual([running.found.status, running.found.bucket, running.found.detail, running.found.childProcess],
    ["idle", "working", "waiting on background job", true]);
  assert.match(plainText(running.line), /WORKING[\s\S]*waiting on background job/);

  appendFileSync(transcript, JSON.stringify({ type: "message", id: "u2", parentId: "a", timestamp: new Date().toISOString(), message: { role: "user", content: "check it" } }) + "\n");
  assert.deepEqual([row().found.bucket, row().found.detail], ["working", "mid-turn"]);

  appendFileSync(transcript, JSON.stringify({ type: "message", id: "a2", parentId: "u2", timestamp: new Date().toISOString(), message: { role: "assistant", content: [{ type: "text", text: "waiting again" }] } }) + "\n");
  assert.deepEqual([row().found.bucket, row().found.detail], ["working", "waiting on background job"]);

  assert.equal(await send({ stop: true }), "stopped");
  childPid = undefined;
  assert.deepEqual([row().found.bucket, row().found.detail], ["idle", "turn ended, nothing running"]);

  childPid = Number(await send({ file: relayFile }));
  assert.deepEqual([row().found.bucket, row().found.detail], ["working", "waiting on background job"], "a relay process with no queued document is not a relay");
  writeFileSync(join(queue, `${Date.now()}-${childPid}.json`), JSON.stringify({ pid: childPid, since: Date.now() }));
  assert.deepEqual([row().found.bucket, row().found.detail], ["needsYou", "request window waiting"]);
  assert.equal(await send({ stop: true }), "stopped");
  childPid = undefined;
  assert.deepEqual([row().found.bucket, row().found.detail], ["idle", "turn ended, nothing running"]);
  console.log("ok   idle Pi with a child is working, returns to idle on exit, and relay takes precedence");
} finally {
  if (childPid) { try { process.kill(childPid); } catch {} }
  agent.kill();
}
