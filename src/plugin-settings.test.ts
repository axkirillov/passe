import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { bundledSettings, editablePlugins, schemaProblem, schemaProblems, settingsProblems, settingsText, userSettings } from "./plugin-settings.ts";

const shipped = ["claude", "compose", "done-card", "expo", "handoff", "jira-inbox", "line", "log", "login", "pi", "row-actions", "waiting"];
const json = (file: string) => JSON.parse(readFileSync(new URL(file, import.meta.url), "utf8"));

test("every schema that ships with passe is valid and accepts the plugin's own settings", () => {
  for (const name of shipped) {
    const schema = json(`../plugins/${name}/settings.schema.json`);
    assert.equal(schemaProblem(schema), undefined, name);
    let own: unknown = {};
    try { own = json(`../plugins/${name}/plugin.json`); } catch {}
    assert.deepEqual(schemaProblems(schema, own), [], name);
  }
});

test("the schemas accept the examples in the READMEs and refuse what the plugins refuse", () => {
  const expo = json("../plugins/expo/settings.schema.json");
  assert.deepEqual(schemaProblems(expo, { agent: "claude", spec: "claude-opus-5-5", effort: "medium", interactive: true, folder: "~/.task/expo", commands: ["twg"], prompt: "prompt.md" }), []);
  assert.deepEqual(schemaProblems(expo, { folder: "relative" }), ['folder must match pattern "^(/|~/)".']);
  const login = json("../plugins/login/settings.schema.json");
  assert.deepEqual(schemaProblems(login, { keys: { login: "l" }, work: { check: ["aws", "sts"], login: ["aws", "sso", "login"] } }), []);
  assert.deepEqual(schemaProblems(login, { work: { check: ["aws"] } }), ["work must have required property 'login'."]);
  const jira = json("../plugins/jira-inbox/settings.schema.json");
  assert.deepEqual(schemaProblems(jira, false), []);
  assert.deepEqual(schemaProblems(jira, { everySeconds: 0 }), ["everySeconds must be >= 1."]);
  const handoff = json("../plugins/handoff/settings.schema.json");
  assert.deepEqual(schemaProblems(handoff, json("../plugins/handoff/defaults.json")), []);
  assert.deepEqual(schemaProblems(handoff, { linkedSlack: "Read the thread." }), []);
  assert.deepEqual(schemaProblems(handoff, { start: "one" }), ["start must be array."]);
  const log = json("../plugins/log/settings.schema.json");
  assert.deepEqual(schemaProblems(log, json("../plugins/log/defaults.json")), []);
  assert.deepEqual(schemaProblems(log, { pages: [{ title: "A", file: "../a.md" }] }), ['pages.0.file must match pattern "^[^/\\\\]+\\.md$".']);
  const line = json("../plugins/line/settings.schema.json");
  assert.deepEqual(schemaProblems(line, { filters: { group: "always", phase: "foldable" }, sender: { group: "relay" }, navigation: { focus: "f" } }), []);
  assert.deepEqual(schemaProblems(line, { switchTo: { families: { Claude: ["opus"] } } }), ["The settings must NOT have additional properties (switchTo)."]);
  const rowActions = json("../plugins/row-actions/settings.schema.json");
  assert.deepEqual(schemaProblems(rowActions, { switchTo: { families: { Claude: ["opus"] } } }), []);
  assert.deepEqual(schemaProblems(line, { filters: { group: "always", colour: "always" } }), ['filters has an unknown name "colour". Use one of group, phase, workflow, status, harness, model.']);
  const waiting = json("../plugins/waiting/settings.schema.json");
  assert.deepEqual(schemaProblems(waiting, { enabled: "no" }), ["enabled must be boolean."]);
  const claude = json("../plugins/claude/settings.schema.json");
  assert.deepEqual(schemaProblems(claude, { models: [{ id: "opus", label: "Opus 5.5", spec: "claude-opus-5-5", efforts: ["medium", "high"] }], default: "opus" }), []);
  assert.deepEqual(schemaProblems(claude, { models: [{ id: "opus", label: "Opus", agent: "claude", spec: "claude-opus-5-5", efforts: ["medium"] }] }), ["models.0 must NOT have additional properties (agent)."]);
  const pi = json("../plugins/pi/settings.schema.json");
  assert.deepEqual(schemaProblems(pi, { models: [{ id: "neon", label: "Neon", spec: "google/gemini-4-neon", efforts: ["off", "high"] }] }), []);
  assert.equal(schemaProblems(pi, { models: [{ id: "neon", label: "Neon", spec: "gemini-4-neon", efforts: ["high"] }] }).length, 1, "a pi spec names its provider");
  const compose = json("../plugins/compose/settings.schema.json");
  assert.deepEqual(schemaProblems(compose, { task: "workhorse", keys: { "open-task": ["Cmd+T"] } }), []);
});

test("a save is checked as JSON, then against the schema, then by the plugin", async () => {
  const schema = { type: "object", properties: { size: { type: "number" } } };
  const check = (value: unknown) => (value as { size: number }).size > 3 ? ["size is too big."] : [];
  assert.match((await settingsProblems("{", { schema, check }))[0], /^The file is not JSON/);
  assert.deepEqual(await settingsProblems('{"size":"x"}', { schema, check }), ["size must be number."]);
  assert.deepEqual(await settingsProblems('{"size":5}', { schema, check }), ["size is too big."]);
  assert.deepEqual(await settingsProblems('{"size":2}', { schema, check }), []);
  assert.deepEqual(await settingsProblems('{"size":2}', { schema, check: () => { throw new Error("no"); } }), ["The plugin's settings check failed: no"]);
});

test("the editor lists installed plugins and the defaults they do not replace", () => {
  const dir = mkdtempSync(join(tmpdir(), "passe-plugin-settings-"));
  try {
    const schema = { type: "object" };
    mkdirSync(join(dir, "login"));
    const installed = [{ name: "login", dir: join(dir, "login"), schema, defaults: {} }];
    assert.deepEqual(editablePlugins(dir, installed).map(p => [p.name, p.installed, p.file]), [
      ["claude", false, join(dir, "claude", "plugin.json")],
      ["compose", false, join(dir, "compose", "plugin.json")],
      ["done-card", false, join(dir, "done-card", "plugin.json")],
      ["expo", false, join(dir, "expo", "plugin.json")],
      ["line", false, join(dir, "line", "plugin.json")],
      ["login", true, join(dir, "login", "plugin.json")],
      ["pi", false, join(dir, "pi", "plugin.json")],
      ["row-actions", false, join(dir, "row-actions", "plugin.json")],
      ["waiting", false, join(dir, "waiting", "plugin.json")],
    ]);
    mkdirSync(join(dir, "expo"));
    writeFileSync(join(dir, "expo", "index.ts"), "");
    assert.deepEqual(editablePlugins(dir, installed).map(p => p.name), ["claude", "compose", "done-card", "line", "login", "pi", "row-actions", "waiting"], "an installed expo replaces the default one");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a default plugin's settings open with its defaults until a file exists", () => {
  const dir = mkdtempSync(join(tmpdir(), "passe-plugin-settings-"));
  try {
    const done = editablePlugins(dir, []).find(p => p.name === "done-card")!;
    assert.deepEqual(JSON.parse(settingsText(done)), bundledSettings.find(p => p.name === "done-card")!.defaults);
    assert.equal(userSettings(dir, "done-card"), undefined);
    mkdirSync(join(dir, "done-card"));
    writeFileSync(done.file, '{"keys":{"done":"x"}}');
    assert.equal(settingsText(done), '{"keys":{"done":"x"}}');
    assert.deepEqual(userSettings(dir, "done-card"), { keys: { done: "x" } });
    writeFileSync(join(dir, "done-card", "index.ts"), "");
    assert.equal(userSettings(dir, "done-card"), undefined, "a replacing plugin's settings are its own");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
