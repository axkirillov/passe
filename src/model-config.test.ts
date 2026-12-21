import { fixtureProfiles } from "./fixture-profiles.ts";
import { installHarnessFixtures } from "./fixture-models.ts";
import "./fixture-workflow-host.ts";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { buildSync } from "esbuild";

import { modelOf, pickOf, taskAgentOf } from "./agent.ts";
import { astraSpec, modelFor as switchToAstra, onAstra } from "./fixture-pi-astra.ts";
import { currentPick, editedCatalog, loadModels, modelsTrouble, noModels, useNamedPicks, type NamedPicksSource } from "./model-config.ts";
import { harnessSettings } from "./harness-plugins.ts";
import { fixtureCatalog } from "./fixture-catalog.ts";
import { catalog, configureModels, defaultModelId, defaultPick, modelPick, models, parseCatalog, pickFlags } from "./models.ts";
import { switcherRowItems as rowItems } from "./fixture-line-switcher.ts";
import { restartFor } from "./rowmenu.ts";
import { parkedItems } from "../plugins/row-actions/menus.ts";
import { blank, parse } from "../plugins/workflows/workflow.ts";
import type { Session } from "./line.ts";

const original = { ...fixtureCatalog, profiles: fixtureProfiles };
const root = mkdtempSync(join(tmpdir(), "passe-models-"));
const previous = process.env.RELAY_QUEUE_DIR;
process.env.RELAY_QUEUE_DIR = join(root, "queue");
const settingsOf = (agent: string) => join(root, "task", "plugins", agent, "plugin.json");
type Listed = { models: { agent: string }[]; defaults: Record<string, string> };
function writeCatalog(listed: Listed): void {
  for (const agent of ["claude", "pi"]) {
    mkdirSync(join(root, "task", "plugins", agent), { recursive: true });
    const own = listed.models.filter((model) => model.agent === agent).map(({ agent: _, ...model }) => model);
    writeFileSync(settingsOf(agent), JSON.stringify({ models: own, ...(listed.defaults[agent] && { default: listed.defaults[agent] }) }));
  }
}

const custom = {
  models: [
    { id: "verse", label: "Verse 6", agent: "claude", spec: "claude-verse-6", efforts: ["low", "high"] },
    { id: "sol", label: "7 Sol", agent: "pi", spec: "openai-codex/gpt-7-sol", efforts: ["minimal", "high"] },
    { id: "swift", label: "Swift", agent: "pi", spec: "another/swift-3", efforts: ["off", "max"] },
  ],
  defaults: { claude: "verse", pi: "swift" },
};

const parsedCustom = { ...custom, profiles: fixtureProfiles };
installHarnessFixtures(join(root, "task"));

try {
  assert.equal(loadModels(), noModels);
  assert.equal(catalog(), null);
  assert.deepEqual(models, []);
  assert.equal(modelsTrouble(), noModels);
  assert.throws(() => defaultModelId("claude"), /no model catalog/);
  const bare = { agent: "claude", model: "claude-opus-5-5", effort: "high", status: "idle", bucket: "working" } as Session;
  const offered = (key: string) => [{ kind: "note", label: "No harness has a model yet." }, { kind: "act", label: "Open plugin settings", act: "models", key }];
  assert.deepEqual(rowItems(bare).flatMap((item) => item.kind === "submenu" && item.label === "Switch to" ? item.items : []), offered("o"));
  assert.deepEqual(parkedItems(undefined, { agent: "claude", model: "claude-opus-5-5", effort: "high" }).filter((item) => item.kind === "note" || ("act" in item && item.act === "models")), offered("p"));
  assert.equal(parkedItems(undefined, { agent: "claude" }).some((item) => "act" in item && item.act.startsWith("wake:")), false);
  mkdirSync(join(root, "task", "plugins", "claude"), { recursive: true });
  writeFileSync(settingsOf("claude"), "{not json");
  assert.match(loadModels()!, /claude\/plugin\.json: /);
  assert.equal(catalog(), null);
  assert.match(modelsTrouble()!, /claude\/plugin\.json: /);
  writeCatalog(custom);
  assert.equal(loadModels(), null);
  assert.equal(modelsTrouble(), null);
  assert.deepEqual(catalog(), parsedCustom, "each harness's settings add its models and default to the catalog");
  assert.equal(models.length, 3);
  writeFileSync(settingsOf("claude"), JSON.stringify({ models: [{ ...custom.models[0], agent: undefined, editor: true }] }));
  assert.match(loadModels()!, /needs id, label, spec and efforts only/);
  assert.equal(modelsTrouble(), null);
  assert.deepEqual(catalog(), parsedCustom, "refused settings keep the catalog that was loaded");
  writeFileSync(settingsOf("pi"), JSON.stringify({ models: [{ id: "verse", label: "Verse", spec: "x/verse", efforts: ["low"] }] }));
  writeFileSync(settingsOf("claude"), JSON.stringify({ models: [{ id: "verse", label: "Verse 6", spec: "claude-verse-6", efforts: ["low"] }] }));
  assert.match(loadModels()!, /model id verse is used by both claude and pi/);
  writeCatalog(custom);
  const pickerDir = join(root, "task", "plugins", "aliases");
  mkdirSync(pickerDir, { recursive: true });
  const picker: NamedPicksSource = { plugin: "aliases", dir: pickerDir, namedPicks: { picks: (settings) => (settings as { aliases?: Record<string, { model: string; effort: string }> }).aliases ?? {} } };
  writeFileSync(join(pickerDir, "plugin.json"), JSON.stringify({ aliases: { workhorse: { model: "verse", effort: "high" } } }));
  writeFileSync(join(root, "task", "models.json"), JSON.stringify({ aliases: { stale: { model: "verse", effort: "low" } } }));
  assert.equal(loadModels(), null);
  assert.equal(catalog()?.aliases, undefined, "without a namedPicks plugin there are no aliases, whatever models.json says");
  useNamedPicks(picker);
  assert.equal(loadModels(), null);
  assert.deepEqual(catalog()?.aliases, { workhorse: { model: "verse", effort: "high" } }, "aliases come from the namedPicks plugin, given its settings");
  const edited = editedCatalog({ plugin: "aliases", settings: JSON.stringify({ aliases: { quick: { model: "sol", effort: "high" } } }) }, harnessSettings());
  assert.ok("text" in edited && JSON.parse(edited.text).aliases.quick, "an edit to the namedPicks plugin's settings is checked before it is saved");
  useNamedPicks({ ...picker, namedPicks: { picks: () => { throw new Error("broken"); } } });
  assert.match(loadModels()!, /The aliases plugin gave no names: broken/);
  useNamedPicks(undefined);
  loadModels();
  assert.equal(defaultModelId("claude"), "verse");
  assert.deepEqual(pickOf("claude"), { model: "verse", effort: "low" });
  assert.deepEqual(pickOf("pi"), { model: "swift", effort: "off" });
  assert.deepEqual(defaultPick("sol"), { model: "sol", effort: "minimal" });
  assert.deepEqual(pickFlags({ model: "verse", effort: "high" }), ["--model", "claude-verse-6", "--effort", "high"]);
  assert.deepEqual(pickFlags({ model: "swift", effort: "off" }), ["--model", "another/swift-3", "--thinking", "off"]);
  assert.deepEqual(modelPick({ model: "sol", effort: "minimal" }), { model: "sol", effort: "minimal" });
  assert.equal(modelPick({ model: "opus", effort: "high" }), null);
  assert.equal(modelPick({ model: "verse", effort: "max" }), null);
  assert.equal(taskAgentOf("astra"), null);
  assert.equal(astraSpec(), undefined);
  assert.deepEqual(switchToAstra({ agent: "pi", address: "a", worktree: "tree" } as Session, undefined), { why: "Astra is not in the model catalog." });
  assert.ok(blank().includes("agent: claude\n    model: claude-verse-6\n    effort: low"));
  assert.equal(parkedItems().some((item) => item.kind === "submenu" && item.label === "Verse 6"), true);
  assert.equal(parkedItems().some((item) => item.kind === "submenu" && item.label === "Opus 5.5"), false);
  const row = { agent: "pi", model: "swift-3", effort: "off", status: "idle", bucket: "working" } as Session;
  const menu = rowItems(row).flatMap((item) => item.kind === "submenu" && item.label === "Switch to" ? item.items : []);
  assert.ok(menu.some(group => group.kind === "submenu" && group.label === "Other models" && group.checked && group.items.some(item => item.kind === "submenu" && item.label === "Swift" && item.checked)));
  assert.deepEqual(restartFor("pick:swift:max", row), { flag: "--thinking max", label: "Max", choice: { model: "swift", effort: "max" } });
  assert.equal(restartFor("pick:sol:high", row), undefined);
  assert.ok("phases" in parse(blank()));

  const withAstra = { ...custom, models: [...custom.models, { id: "astra", label: "Nova", agent: "pi", spec: "another/gpt-7-nova", efforts: ["medium", "max"] }] };
  configureModels(withAstra);
  assert.equal(taskAgentOf("astra"), "astra");
  assert.equal(astraSpec(), "another/gpt-7-nova");
  assert.equal(modelOf("astra"), "another/gpt-7-nova");
  assert.equal(onAstra("gpt-7-nova"), true);
  loadModels();

  const wakeActs = () => parkedItems().flatMap((item) => item.kind === "submenu" ? item.items : []).flatMap((item) => "act" in item ? [item.act] : []);
  const asOffered = (act: string) => { const [, model, effort] = act.split(":"); return { model, effort }; };
  const offeredBefore = wakeActs();
  assert.ok(offeredBefore.includes("wake:verse:high"));
  writeCatalog({ ...custom, models: [{ ...custom.models[0], efforts: ["low"] }, ...custom.models.slice(1)] });
  assert.equal(currentPick(asOffered("wake:verse:high")), null, "main refuses a pick offered before the settings dropped it");
  assert.deepEqual(currentPick(asOffered("wake:verse:low")), { model: "verse", effort: "low" });
  writeCatalog(withAstra);
  configureModels(withAstra);
  const offeredAfter = wakeActs();
  assert.ok(offeredAfter.includes("wake:astra:max"));
  configureModels(custom);
  assert.equal(modelPick(asOffered("wake:astra:max")), null);
  assert.deepEqual(currentPick(asOffered("wake:astra:max")), { model: "astra", effort: "max" }, "main accepts a pick another realm offered from settings it has not loaded yet");
  writeCatalog(custom);
  loadModels();

  const browser = buildSync({ entryPoints: [new URL("./models.ts", import.meta.url).pathname], bundle: true, platform: "browser", format: "iife", globalName: "TestModels", write: false });
  const scope: { passe: { modelCatalog: unknown }; TestModels?: typeof import("./models.ts") } = { passe: { modelCatalog: parsedCustom } };
  runInNewContext(browser.outputFiles[0].text, scope);
  assert.deepEqual(JSON.parse(JSON.stringify(scope.TestModels!.models)), custom.models);
  assert.deepEqual(JSON.parse(JSON.stringify(scope.TestModels!.defaultPick("swift"))), { model: "swift", effort: "off" });

  const broken = [
    { ...custom, models: [] },
    { ...custom, defaults: { claude: "sol", pi: "swift" } },
    { ...custom, models: [custom.models[0], { ...custom.models[0] }, custom.models[2]] },
    { ...custom, models: [{ ...custom.models[0], spec: "bad/spec" }, custom.models[1], custom.models[2]] },
    { ...custom, models: [{ ...custom.models[0], efforts: ["off"] }, custom.models[1], custom.models[2]] },
    { ...custom, models: [{ ...custom.models[0], efforts: ["low", "low"] }, custom.models[1], custom.models[2]] },
    { ...custom, models: [{ ...custom.models[0], label: "" }, custom.models[1], custom.models[2]] },
    { ...custom, models: [{ ...custom.models[0], id: "swift" }, custom.models[1], custom.models[2]] },
  ];
  for (const value of broken) assert.throws(() => parseCatalog(value));
  writeFileSync(settingsOf("pi"), "{not json");
  assert.match(loadModels()!, /pi\/plugin\.json/);
  assert.deepEqual(catalog(), parsedCustom);
  rmSync(join(root, "task", "plugins"), { recursive: true });
  assert.equal(loadModels(), noModels);
  assert.equal(catalog(), null);
  configureModels(original);
  assert.ok(blank().includes("agent: claude\n    model: opus\n    effort: medium"));
  assert.equal(astraSpec(), original.models[2].spec);
} finally {
  configureModels(original);
  if (previous === undefined) delete process.env.RELAY_QUEUE_DIR;
  else process.env.RELAY_QUEUE_DIR = previous;
  rmSync(root, { recursive: true, force: true });
}
console.log("ok   the catalog loads from the harness settings, validates, crosses to the browser, drives menus and defaults, and reports missing or broken settings instead of falling back");
