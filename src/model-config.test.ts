import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { buildSync } from "esbuild";

import { modelOf, pickOf, taskAgentOf } from "./agent.ts";
import { astraSpec, modelFor as switchToAstra, onAstra } from "../plugins/pi/astra.ts";
import { currentPick, loadModels, modelConfigFile, modelsTrouble } from "./model-config.ts";
import { fixtureCatalog } from "./fixture-catalog.ts";
import { catalog, configureModels, defaultModelId, defaultPick, modelPick, models, parseCatalog, pickFlags } from "./models.ts";
import { switcherRowItems as rowItems } from "./fixture-line-switcher.ts";
import { parkedItems, restartFor } from "./rowmenu.ts";
import { blank, parse } from "./workflow.ts";
import type { Session } from "./line.ts";

const original = fixtureCatalog;
const example = JSON.parse(readFileSync(new URL("../models.example.json", import.meta.url), "utf8"));
assert.ok(parseCatalog(example).models.every((model) => !model.efforts.includes("max")));
const root = mkdtempSync(join(tmpdir(), "passe-models-"));
const previous = process.env.RELAY_QUEUE_DIR;
process.env.RELAY_QUEUE_DIR = join(root, "queue");
const file = modelConfigFile();

const custom = {
  models: [
    { id: "verse", label: "Verse 6", agent: "claude", spec: "claude-verse-6", efforts: ["low", "high"] },
    { id: "sol", label: "7 Sol", agent: "pi", spec: "openai-codex/gpt-7-sol", efforts: ["minimal", "high"] },
    { id: "swift", label: "Swift", agent: "pi", spec: "another/swift-3", efforts: ["off", "max"] },
  ],
  defaults: { claude: "verse", pi: "swift" },
  expo: { agent: "pi", spec: "openai-codex/gpt-6-luna", effort: "xhigh" },
};

const parsedCustom = { ...custom, expo: { ...custom.expo, interactive: true } };

try {
  assert.match(loadModels()!, /^There is no .*models\.json\.$/);
  assert.equal(catalog(), null);
  assert.deepEqual(models, []);
  assert.match(modelsTrouble()!, /^There is no /);
  assert.throws(() => defaultModelId("claude"), /no model catalog/);
  const bare = { agent: "claude", model: "claude-opus-5-5", effort: "high", status: "idle", bucket: "working" } as Session;
  const offered = (key: string) => [{ kind: "note", label: "There is no models.json." }, { kind: "act", label: "Open models.json", act: "models", key }];
  assert.deepEqual(rowItems(bare).flatMap((item) => item.kind === "submenu" && item.label === "Switch to" ? item.items : []), offered("o"));
  assert.deepEqual(parkedItems(undefined, { agent: "claude", model: "claude-opus-5-5", effort: "high" }).filter((item) => item.kind === "note" || ("act" in item && item.act === "models")), offered("p"));
  assert.equal(parkedItems(undefined, { agent: "claude" }).some((item) => "act" in item && item.act.startsWith("wake:")), false);
  mkdirSync(join(root, "task"));
  writeFileSync(file, "{not json");
  assert.match(loadModels()!, /models\.json: /);
  assert.equal(catalog(), null);
  assert.match(modelsTrouble()!, /models\.json: /);
  writeFileSync(file, JSON.stringify(custom));
  assert.equal(loadModels(), null);
  assert.equal(modelsTrouble(), null);
  assert.deepEqual(catalog(), parsedCustom, "an expo is interactive unless models.json says otherwise");
  assert.equal(models.length, 3);
  writeFileSync(file, JSON.stringify({ ...custom, editor: { agent: "claude", spec: "claude-verse-6", effort: "low" } }));
  assert.match(loadModels()!, /unknown catalog field/);
  assert.equal(modelsTrouble(), null);
  assert.deepEqual(catalog(), parsedCustom, "a refused file keeps the catalog that was loaded");
  writeFileSync(file, JSON.stringify(custom));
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
  writeFileSync(file, JSON.stringify({ ...custom, models: [{ ...custom.models[0], efforts: ["low"] }, ...custom.models.slice(1)] }));
  assert.equal(currentPick(asOffered("wake:verse:high")), null, "main refuses a pick offered before models.json dropped it");
  assert.deepEqual(currentPick(asOffered("wake:verse:low")), { model: "verse", effort: "low" });
  writeFileSync(file, JSON.stringify(withAstra));
  configureModels(withAstra);
  const offeredAfter = wakeActs();
  assert.ok(offeredAfter.includes("wake:astra:max"));
  configureModels(custom);
  assert.equal(modelPick(asOffered("wake:astra:max")), null);
  assert.deepEqual(currentPick(asOffered("wake:astra:max")), { model: "astra", effort: "max" }, "main accepts a pick another realm offered from a models.json it has not loaded yet");
  writeFileSync(file, JSON.stringify(custom));
  loadModels();

  const browser = buildSync({ entryPoints: [new URL("./models.ts", import.meta.url).pathname], bundle: true, platform: "browser", format: "iife", globalName: "TestModels", write: false });
  const scope: { passe: { modelCatalog: unknown }; TestModels?: typeof import("./models.ts") } = { passe: { modelCatalog: custom } };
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
  writeFileSync(file, "{not json");
  assert.match(loadModels()!, /models\.json/);
  assert.deepEqual(catalog(), parsedCustom);
  rmSync(file);
  assert.match(loadModels()!, /^There is no /);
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
console.log("ok   local catalog loads, validates, crosses to the browser, drives menus and defaults, and reports a missing or broken file instead of falling back");
