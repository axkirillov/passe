import { installHarnessFixtures } from "./fixture-models.ts";
import "./fixture-workflow-host.ts";
import assert from "node:assert/strict";
import { rmSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agentSpec } from "./agent-launch.ts";
import { harnesses, harnessProfiles, loadHarnesses, savedHarness } from "./harness-plugins.ts";
import { reopen } from "./restore.ts";
import { launchFlags } from "./lifecycle.ts";
import { catalog, configureModels, defaultModelId, pickFlags } from "./models.ts";
import { parsePassConfig, passConfigFile } from "./passe-config.ts";
import { pluginsDir } from "./plugins.ts";
import { configuration, successor, type Run, type Pending } from "../plugins/workflows/workflow-run.ts";
import { parkedPick } from "./rowmenu.ts";

const root = mkdtempSync(join(tmpdir(), "passe-harness-"));
process.env.RELAY_QUEUE_DIR = join(root, "queue");
const dir = pluginsDir();
const transcript = join(root, "test.jsonl");
const spec = "openai-codex/gpt-6.3-astra";
function add(folder: string, id: string) {
  const plugin = join(dir, folder);
  mkdirSync(plugin, { recursive: true });
  writeFileSync(join(plugin, "index.ts"), "export {};");
  writeFileSync(join(plugin, "harness.ts"), `
    export const harnessPlugin = {
      version: 1, resumeBy: "transcript",
      model: { id: "${id}", label: "Mock", pattern: ".+", efforts: ["medium", "high"], effortFlag: "--level", explicitDefault: true, requireModel: true },
      ...("${id}" === "codex" && { legacyAgent: "pi", legacyOwners: ["provider"], legacyEffortFlag: "--thinking" }),
      matches: args => args === "mock",
      launch: request => ({ argv: ["mock", request.role, ...request.flags], env: {} })
    };
  `);
}

assert.equal(loadHarnesses(dir).size, 0);
installHarnessFixtures(join(root, "task"));
add("provider", "codex");
const ids = ["claude", "pi", "codex"];
for (let mask = 0; mask < 8; mask++) {
  const enabled = ids.filter((_, index) => mask & (1 << index));
  const entries = loadHarnesses(dir, parsePassConfig({ harnesses: enabled }).harnesses);
  assert.deepEqual([...entries.keys()], enabled);
  const profiles = [...entries.values()].map(plugin => plugin.model);
  if (!enabled.length) {
    configureModels(null, profiles);
    assert.throws(() => defaultModelId(), /Install a harness/);
    continue;
  }
  const models = enabled.map(agent => ({ id: agent + "-model", label: agent, agent,
    spec: agent === "claude" ? "example" : agent === "pi" ? "example/demo" : spec, efforts: ["medium", "high"] }));
  configureModels({ models, defaults: {} }, profiles);
  configureModels(JSON.parse(JSON.stringify(catalog())));
  for (const model of models) {
    assert.equal(defaultModelId(model.agent), model.id);
    assert.equal(pickFlags({ model: model.id, effort: "high" })[2], entries.get(model.agent)!.model.effortFlag);
  }
  if (entries.has("codex")) {
    assert.deepEqual(parkedPick({ agent: "pi", model: spec, effort: "high" }), { model: "codex-model", effort: "high" });
    assert.deepEqual(launchFlags({ agent: "codex", cwd: root }), ["--model", spec, "--level", "medium"]);
  }
}

writeFileSync(passConfigFile(), JSON.stringify({ harnesses: ["codex"] }));
assert.deepEqual(harnessProfiles().map(p => p.id), ["codex"]);
configureModels(null, harnessProfiles());
assert.throws(() => configureModels({ models: [] }, harnessProfiles()), /required/);
assert.throws(() => defaultModelId(), /no model catalog/);
assert.deepEqual(launchFlags({ agent: "codex", cwd: root, flags: ["--model", spec, "--level", "high"] }), ["--model", spec, "--level", "high"]);
configureModels({
  models: [{ id: "astra", label: "Astra", agent: "codex", spec, efforts: ["medium", "high"] }],
  defaults: {},
}, harnessProfiles());
const old = { phases: [{ name: "work", agent: "pi", model: spec, effort: "high", instruction: "work" }], index: 0 } as Run;
assert.deepEqual(configuration(old), { agent: "codex", flags: ["--model", spec, "--level", "high"] });
const pending = { index: 0, chosen: { agent: "pi", flags: ["--model", spec, "--thinking", "high"] } } as Pending;
assert.deepEqual(successor(old, pending), configuration(old));
assert.equal(successor(old, { ...pending, target: "pane" }).agent, "pi");
assert.throws(() => configuration({ ...old, harnesses: ["pi"] }), /Install the pi/);
const header = (owner: string) => writeFileSync(transcript, JSON.stringify({ type: "session", id: "sid", cwd: root, passeProvider: owner }) + "\n");
header("provider");
assert.equal(savedHarness("pi", transcript), "codex");
assert.throws(() => savedHarness("other", transcript), /different harness/);
const dirs = { agent: "/agent", extensions: ["/relay"] };
assert.deepEqual(agentSpec({ agent: "codex", resume: transcript, flags: ["--thinking", "high"] }, dirs).argv, ["mock", "session", "--level", "high"]);
writeFileSync(join(root, ".git"), "gitdir: /fixture");
const restored = await reopen({ cwd: root, sessionId: "sid", agent: "pi", transcript }, async request => {
  assert.equal(request.agent, "codex");
  assert.equal(request.resume, transcript);
  return { ok: false, why: "launch observed" };
});
assert.deepEqual(restored, { ok: false, why: "launch observed" });
header("missing");
assert.throws(() => savedHarness("pi", transcript), /Install the missing/);
assert.equal(harnesses().has("pi"), false);
add("fourth", "local");
assert.equal(loadHarnesses(dir).size, 4);
rmSync(join(dir, "pi"), { recursive: true });
add("replacement", "pi");
assert.equal(loadHarnesses(dir).get("pi")?.model.label, "Mock");
add("duplicate", "pi");
assert.throws(() => loadHarnesses(dir), /More than one/);
