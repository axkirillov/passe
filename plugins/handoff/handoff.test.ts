import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { promptFrom, requestFrom } from "./handoff.ts";
import { defaults, fill, settingsFrom, settingsOf } from "./settings.ts";

const home = mkdtempSync(join(tmpdir(), "passe-handoff-plugin-"));
try {
  const task = join(home, "request.md");
  writeFileSync(task, "Fix the thing.\n");

  const manifest = join(home, "list.json");
  const missing = join(home, "missing");
  writeFileSync(manifest, JSON.stringify([task, missing, task]));
  const mixed = promptFrom(defaults, { kind: "start", task, transcripts: manifest, workflow: true });
  assert.match(mixed, /could not read transcript entries 2 of 3/);
  assert.match(mixed, /Check readability in this session/);
  writeFileSync(manifest, JSON.stringify([task]));
  assert.match(promptFrom(defaults, { kind: "start", task, transcripts: manifest, workflow: true }), /could read all listed/);
  const warning = "The launcher could not read the transcript list. Check readability in this session and record any gaps in the task log if available. Continue with the readable history.";
  const started = promptFrom(defaults, { kind: "start", task, transcripts: "/list.json", workflow: false });
  assert.equal(started, `Read ${task} first; it is the task. ${defaults.done} Prior sessions transcript list (oldest→newest): "/list.json". ${warning}`);

  const handedOff = promptFrom(defaults, { kind: "handoff", task, transcripts: "/list.json", workflow: true, note: "Next, deploy.", unread: "A reply came." });
  assert.equal(handedOff, `passe handoff. Read ${task} first; it is the original task. Prior sessions transcript list (oldest→newest): "/list.json". ${warning}\n\nMessage from the previous session (for context):\nNext, deploy.\n\nA reply came.`);

  const bare = promptFrom(defaults, { kind: "reopen", workflow: true, said: "It was reopened." });
  assert.equal(bare, "passe handoff. It was reopened.");

  const slackTask = join(home, "slack.md");
  writeFileSync(slackTask, "see https://example.slack.com/archives/C1ABC/p1793784082463159");
  const linked = { ...defaults, linkedSlack: "Read the thread." };
  assert.match(promptFrom(linked, { kind: "start", task: slackTask, workflow: true }), /it is the task\. Read the thread\.$/);
  assert.doesNotMatch(promptFrom(linked, { kind: "start", task, workflow: true }), /Read the thread/);
  assert.doesNotMatch(promptFrom(defaults, { kind: "start", task: slackTask, workflow: true }), /Slack|thread/);

  assert.equal(requestFrom(defaults, "Bring your log up to date."),
    "Stop the session and hand it over. Bring your log up to date. Write a short message for the next session to a markdown file: where you stopped and what comes next. Then run `passe handoff --message <file.md>` as your last action, and do nothing after it.");
  assert.doesNotMatch(requestFrom(defaults, ""), /  /);

  assert.equal(fill("a {x} b", { x: "1" }), "a 1 b");
  assert.equal(fill("a {x} b", { x: undefined }), undefined);
  assert.equal(fill("a {x} b", { x: "" }), undefined);
  assert.equal(fill("a {y} b", { x: "1" }), "a {y} b");

  assert.deepEqual(settingsOf({ done: "" }), { ...defaults, done: "" });
  assert.throws(() => settingsOf([]), /must be an object/);
  assert.throws(() => settingsOf({ start: "one" }), /start must be a list/);
  assert.throws(() => settingsOf({ done: 1 }), /done must be a string/);
  assert.throws(() => settingsOf({ other: "" }), /unknown handoff setting other/);

  const file = join(home, "plugin.json");
  assert.deepEqual(settingsFrom(file), defaults);
  writeFileSync(file, JSON.stringify({ linkedSlack: "Read it." }));
  assert.equal(settingsFrom(file).linkedSlack, "Read it.");
  writeFileSync(file, "{broken");
  assert.throws(() => settingsFrom(file), new RegExp(file.replaceAll(".", "\\.")));
} finally {
  rmSync(home, { recursive: true, force: true });
}
console.log("handoff plugin: prompts, requests and settings passed");
