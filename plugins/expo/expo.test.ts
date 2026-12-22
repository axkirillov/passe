import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { expoPlugin, settingsFile, settingsOf } from "./expo.ts";

const home = mkdtempSync(join(tmpdir(), "expo-plugin-"));
const fallback = { agent: "claude", spec: "claude-opus-5-5", effort: "medium", interactive: true };
const task = { dir: join(home, "round"), request: "Fix the feed", workflowOnly: false, workflowFile: join(home, "round", "workflow.yaml"), sessions: [] };
const passe = { taskHome: home, fallback, passeCommands: ["passe sessions", "passe start", "passe expo done"], doneCardGuide: "the done card guide" };

try {
  assert.deepEqual(settingsOf(undefined, home, fallback), { ...fallback, folder: join(home, "expo"), commands: [] }, "without settings the expo uses the fallback model and the task home's expo folder");
  assert.deepEqual(settingsOf({ effort: "high", interactive: false, folder: "~/expo" }, home, fallback), { ...fallback, effort: "high", interactive: false, folder: join(homedir(), "expo"), commands: [] });
  assert.equal(settingsOf({ folder: "/srv/expo/" }, home, fallback).folder, "/srv/expo");
  for (const bad of [{ folder: "expo" }, { folder: 42 }, { commands: "twg" }, { commands: [""] }, { commands: ["a\nb"] }, { prompt: "" }, { interactive: "no" }, { agent: "" }, { colour: "red" }, [], null]) {
    assert.throws(() => settingsOf(bad, home, fallback), /expo/);
  }

  const planned = expoPlugin.plan(task, passe);
  assert.equal(planned.folder, join(home, "expo"));
  assert.equal(planned.agent, "claude");
  assert.match(planned.prompt, /<task>\nFix the feed\n<\/task>/);
  assert.match(planned.prompt, /the done card guide/, "the prompt carries passe's Done card guide");
  assert.deepEqual(planned.commands, [], "without settings the expo runs only passe's own commands");
  assert.doesNotMatch(planned.prompt, /twg|slack|development\/repos|scratch|<setup>/i, "the built-in prompt carries no one user's setup");

  const wake = expoPlugin.plan({
    ...task,
    request: "Wake feed-fix and tell it to wait",
    sessions: ["parked  shop/feed-fix  1d ago  Fix the feed"],
  }, passe);
  assert.match(wake.prompt, /wake a parked session and tell it to wait, use passe start/);
  assert.match(wake.prompt, /choose a different worktree name/);
  assert.match(wake.prompt, /exact requested action is already running, parked or complete and the user asks for nothing new/);
  assert.deepEqual(wake.commands, []);

  mkdirSync(dirname(settingsFile(home)), { recursive: true });
  writeFileSync(settingsFile(home), JSON.stringify({ spec: "claude-fable-5-2", folder: join(home, "elsewhere") }));
  const configured = expoPlugin.plan(task, passe);
  assert.equal(configured.spec, "claude-fable-5-2", "plugin.json overrides the fallback");
  assert.equal(configured.folder, join(home, "elsewhere"));
  writeFileSync(settingsFile(home), JSON.stringify({ commands: [" twg "], prompt: "prompt.md" }));
  writeFileSync(join(dirname(settingsFile(home)), "prompt.md"), "Repositories live in ~/repos.\n");
  const setup = expoPlugin.plan(task, passe);
  assert.deepEqual(setup.commands, ["twg"], "plugin.json adds the expo's own commands");
  assert.match(setup.prompt, /<task>\nFix the feed\n<\/task>\n\n<setup>\nRepositories live in ~\/repos\.\n<\/setup>/, "the prompt file is quoted after the task");
  rmSync(join(dirname(settingsFile(home)), "prompt.md"));
  assert.throws(() => expoPlugin.plan(task, passe), /prompt\.md/, "a missing prompt file says which file");
  writeFileSync(settingsFile(home), "{ torn");
  assert.throws(() => expoPlugin.plan(task, passe), /plugin\.json/, "a broken plugin.json says which file");

  writeFileSync(join(home, "routing.md"), "- feed work goes to admin-service\n");
  rmSync(settingsFile(home));
  assert.match(expoPlugin.plan({ ...task, sessions: ["parked  passe/later  1d ago"] }, passe).prompt, /<routing>\n- feed work goes to admin-service\n<\/routing>\n\n<sessions>\nparked  passe\/later  1d ago\n<\/sessions>$/);
  console.log("ok   the default expo plugin reads its settings and builds the routing prompt");
} finally { rmSync(home, { recursive: true, force: true }); }
