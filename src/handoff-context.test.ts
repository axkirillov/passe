import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = realpathSync(mkdtempSync(join(tmpdir(), 'passe-handoff-"context"-')));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { openingMessage, transcriptChain, transcriptList } = await import("./handoff-context.ts");
const { installSessionPlugin } = await import("./fixture-session-plugins.ts");
const { rememberSession } = await import("./task-history.ts");
const { start } = await import("./log.ts");
const { artifactsDir, roundDir } = await import("./paths.ts");
const { pluginsDir } = await import("./plugins.ts");
const { messagePath, preparedMessage, saveMessage } = await import("./continuation.ts");

try {
  const session = { agent: "pi" as const, sessionId: "session-1" };
  assert.equal(preparedMessage(session), undefined);
  const prepared = "# Next steps\n\nThe tests pass. Next, deploy the change.\n";
  writeFileSync(join(home, "handoff.md"), prepared);
  assert.equal(preparedMessage(session), undefined);
  const path = messagePath(session);
  assert.equal(path, join(home, "task", "continuations", "pi", "session-1", "message.md"));
  assert.throws(() => saveMessage(session, " \n"), /empty/);
  assert.equal(preparedMessage(session), undefined);
  saveMessage(session, prepared);
  assert.equal(preparedMessage(session), prepared);
  assert.equal(preparedMessage({ ...session, sessionId: "session-2" }), undefined);
  assert.equal(preparedMessage({ ...session, agent: "claude" }), undefined);
  assert.equal(readFileSync(path, "utf8"), prepared);
  assert.throws(() => messagePath({ ...session, sessionId: "" }));
  assert.throws(() => messagePath({ ...session, sessionId: ".." }));
  assert.match(messagePath({ ...session, sessionId: "../other" }), /%2Fother/);
  const unreadable = { ...session, sessionId: "unreadable" };
  mkdirSync(messagePath(unreadable), { recursive: true });
  assert.throws(() => preparedMessage(unreadable), /EISDIR/);

  const id = "20261109-000000-ad-hoc";
  const log = start(id, "Fix the thing.");
  const task = join(home, "request.md");
  writeFileSync(task, "Fix the thing.\n");
  const first = join(home, "first.jsonl");
  const second = join(home, "second with spaces; punctuation.jsonl");
  const third = join(home, "third.jsonl");
  const member = (sessionId: string, startedAt: number) => ({ agent: "claude" as const, sessionId, cwd: home, startedAt });
  rememberSession(id, member("b", 2), second);
  rememberSession(id, member("a", 1), first);
  rememberSession(id, member("c", 3), first);
  assert.deepEqual(transcriptChain(id), [first, second]);
  assert.deepEqual(transcriptChain(id, third), [first, second, third]);
  assert.deepEqual(transcriptChain(id, first), [second, first]);
  assert.deepEqual(transcriptChain(undefined, third), [third]);
  assert.deepEqual(transcriptChain("20261109-000000-unknown"), []);
  const list = transcriptList(id, third);
  assert.deepEqual(JSON.parse(readFileSync(list!, "utf8")), [first, second, third]);
  assert.notEqual(transcriptList(id, third), list);
  assert.equal(transcriptList("20261109-000000-unknown"), undefined);

  assert.equal(openingMessage({ kind: "start", task, log }), "Fix the thing.");
  assert.equal(openingMessage({ kind: "wake", task, log, note: "Wake up and check CI." }), "Wake up and check CI.");
  assert.equal(openingMessage({ kind: "reopen", log, note: "Reopened.", said: "Also this.", unread: "Unread reply." }), "Reopened.\n\nAlso this.\n\nUnread reply.");
  assert.equal(openingMessage({ kind: "start", task: join(home, "absent.md") }), "");

  installSessionPlugin("log");
  const withLog = openingMessage({ kind: "start", task, log });
  assert.ok(withLog.startsWith("Fix the thing.\n\n"));
  assert.ok(withLog.includes(`Your log is ${log}. Read it and keep it current.`));
  assert.ok(withLog.includes(artifactsDir(id)));
  assert.doesNotMatch(openingMessage({ kind: "start", task }), /Your log is/);

  installSessionPlugin("handoff");
  const started = openingMessage({ kind: "start", task, log, transcript: third });
  assert.ok(started.startsWith(`Read ${task} first; it is the task.`));
  assert.match(started, /passe task done --message/);
  const named = JSON.parse(started.match(/Prior sessions transcript list \(oldest→newest\): ("(?:\\.|[^"\\])*")/)![1]);
  assert.deepEqual(JSON.parse(readFileSync(named, "utf8")), [first, second, third]);
  assert.ok(started.indexOf("Prior sessions transcript list") < started.indexOf("Your log is"));
  assert.doesNotMatch(started, /Message from the previous session|Slack/);

  const handedOff = openingMessage({ kind: "handoff", task, log, note: prepared });
  assert.ok(handedOff.startsWith(`passe handoff. Read ${task} first; it is the original task.`));
  assert.ok(handedOff.includes(`Message from the previous session (for context):\n${prepared.trim()}`));
  assert.ok(handedOff.indexOf(prepared.trim()) < handedOff.indexOf("Your log is"));
  assert.doesNotMatch(openingMessage({ kind: "handoff", log }), /Read .* first|Message from the previous session/);

  mkdirSync(roundDir(id), { recursive: true });
  writeFileSync(join(roundDir(id), "workflow-state.json"), "{}");
  assert.match(openingMessage({ kind: "handoff", task, log }), /passe task done/);
  const { useWorkflowsPlugin } = await import("./fixture-workflows.ts");
  useWorkflowsPlugin();
  assert.doesNotMatch(openingMessage({ kind: "handoff", task, log }), /passe task done/);
  rmSync(join(roundDir(id), "workflow-state.json"));

  const slackTask = join(home, "slack-request.md");
  writeFileSync(slackTask, "look at https://example.slack.com/archives/C1ABC/p1793784082463159 please");
  assert.doesNotMatch(openingMessage({ kind: "start", task: slackTask }), /Slack/);
  const linkedSlack = "Read the whole Slack conversation first.";
  writeFileSync(join(pluginsDir(), "handoff", "plugin.json"), JSON.stringify({ linkedSlack }));
  assert.ok(openingMessage({ kind: "start", task: slackTask }).includes(linkedSlack));
  assert.ok(!openingMessage({ kind: "start", task }).includes(linkedSlack));
  assert.ok(!openingMessage({ kind: "start", task: join(home, "absent.md") }).includes(linkedSlack));

  writeFileSync(join(pluginsDir(), "handoff", "plugin.json"), JSON.stringify({ start: ["Begin with {task}."], done: "" }));
  const custom = openingMessage({ kind: "start", task, log });
  assert.ok(custom.startsWith(`Begin with ${task}.`));
  assert.doesNotMatch(custom, /passe task done/);

  writeFileSync(join(pluginsDir(), "handoff", "plugin.json"), JSON.stringify({ unknown: true }));
  assert.throws(() => openingMessage({ kind: "start", task }), /unknown handoff setting unknown/);
} finally {
  rmSync(home, { recursive: true, force: true });
}
console.log("opening messages with and without plugins, history transcript chains, and session-specific messages passed");
