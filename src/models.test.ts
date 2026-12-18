import "./fixture-catalog.ts";
import assert from "node:assert/strict";
import { homedir } from "node:os";
import { join } from "node:path";
import { choiceOf, harnessOf, modelOf, pickOf } from "./agent.ts";
import { launchFlags } from "./lifecycle.ts";
import { fixtureCatalog } from "./fixture-catalog.ts";
import { configureModels, defaultPick, expoFolder, modelAlias, targetPick, modelAliases, models, parseCatalog, modelPick, pickFlags, pickFromAct } from "./models.ts";
import { restartFor } from "./rowmenu.ts";
import { roundFlags } from "./session-cli.ts";
import { taskHome } from "./paths.ts";

assert.deepEqual(models.map(model => [model.label, model.agent, model.spec]), [
  ["Opus 5.5", "claude", "claude-opus-5-5"],
  ["Fable 5.2", "claude", "claude-fable-5-2"],
  ["Astra", "pi", "openai-codex/gpt-6.2-astra"],
  ["6.2 Sol", "pi", "openai-codex/gpt-6.2-sol"],
]);
for (const model of models) {
  assert.equal(defaultPick(model.id).effort, model.id === "fable" ? "high" : "medium");
  for (const effort of model.efforts) {
    const pick = { model: model.id, effort };
    assert.deepEqual(choiceOf(pick), pick);
    assert.deepEqual(pickFromAct(`move:${model.id}:${effort}`), pick);
    assert.equal(harnessOf(pick), model.agent);
    assert.equal(modelOf(pick), model.spec);
    assert.deepEqual(pickFlags(pick), ["--model", model.spec, model.agent === "claude" ? "--effort" : "--thinking", effort]);
    assert.deepEqual(restartFor(`pick:${model.id}:${effort}` as never), {
      flag: `${model.agent === "claude" ? "--effort" : "--thinking"} ${effort}`,
      label: effort === "xhigh" ? "XHigh" : effort === "max" ? "Max" : effort === "medium" ? "Medium" : "High",
      choice: { model: model.id, effort },
    });
  }
}
for (const value of [null, "fable", {}, { model: "fable", effort: "medium" }, { model: "sol", effort: "low" }, { model: "bogus", effort: "max" }, { model: "__proto__", effort: "max" }]) {
  assert.equal(modelPick(value), null);
}
for (const act of ["move:fable:high:extra", "move:sol:low", "move:astra", "pick:sol:medium"]) assert.equal(pickFromAct(act), null);
for (const act of ["pick:sonnet:high", "pick:fable:low", "pick:opus:low", "pick:fable:high:extra", "pick:constructor:high"]) assert.equal(restartFor(act as never), undefined);
assert.deepEqual(pickOf("claude"), defaultPick("opus"));
assert.deepEqual(pickOf("pi"), defaultPick("sol"));
assert.deepEqual(pickOf("astra"), defaultPick("astra"));
assert.deepEqual(launchFlags({ cwd: "/fixture", agent: "claude" }), ["--effort", "medium"]);
assert.deepEqual(launchFlags({ cwd: "/fixture", agent: "claude", flags: ["--effort", "max"] }), ["--effort", "max"]);
assert.deepEqual(launchFlags({ cwd: "/fixture", agent: "claude", flags: ["--effort=xhigh"] }), ["--effort=xhigh"]);
assert.deepEqual(launchFlags({ cwd: "/fixture", agent: "claude", resume: "existing" }), []);
assert.deepEqual(launchFlags({ cwd: "/fixture", agent: "pi" }), []);
assert.deepEqual(roundFlags("claude", "opus", undefined, true), ["--model", "opus"]);
assert.equal(roundFlags("pi", undefined, undefined, false), undefined);
assert.throws(() => roundFlags("claude", "opus", "high --model bogus", true), /effort is invalid/);
assert.throws(() => roundFlags("claude", 42, "high", true), /model is invalid/);
const withExpo = (expo: Record<string, unknown>) => parseCatalog({ ...fixtureCatalog, expo });
const { interactive: _, ...pinned } = fixtureCatalog.expo;
assert.equal(withExpo(pinned).expo.interactive, true);
assert.equal(withExpo({ ...pinned, interactive: false }).expo.interactive, false);
assert.throws(() => withExpo({ ...pinned, interactive: "no" }), /interactive must be true or false/);
assert.equal(withExpo(pinned).expo.folder, undefined);
assert.equal(withExpo({ ...pinned, folder: "~/expo" }).expo.folder, "~/expo");
for (const folder of ["expo", "", 42]) assert.throws(() => withExpo({ ...pinned, folder }), /folder must be an absolute path/);
assert.equal(expoFolder(), join(taskHome(), "expo"), "without a folder the expo runs in the task home");
configureModels({ ...fixtureCatalog, expo: { ...pinned, folder: "~/expo" } });
assert.equal(expoFolder(), join(homedir(), "expo"));
configureModels({ ...fixtureCatalog, expo: { ...pinned, folder: "/srv/expo/" } });
assert.equal(expoFolder(), "/srv/expo");
configureModels(fixtureCatalog);
const withAliases = (aliases: unknown) => ({ ...fixtureCatalog, aliases });
const aliases = { workhorse: { model: "opus", effort: "medium" }, "the bearded one": { model: "fable", effort: "high" } };
assert.deepEqual(parseCatalog(withAliases(aliases)).aliases, aliases);
assert.equal(parseCatalog(fixtureCatalog).aliases, undefined);
for (const bad of [[], null, { "": aliases.workhorse }, { "has:colon": aliases.workhorse }, { "two  spaces": aliases.workhorse }, { "trailing\n": aliases.workhorse }]) {
  assert.throws(() => parseCatalog(withAliases(bad)), /alias/);
}
for (const target of [{ model: "sol", effort: "off" }, { model: "missing", effort: "high" }, { model: "opus" }, { ...aliases.workhorse, chrome: true }]) {
  assert.throws(() => parseCatalog(withAliases({ workhorse: target })), /alias workhorse/);
}
const withTask = (task: unknown, extra: Record<string, unknown> = {}) => ({ ...fixtureCatalog, ...extra, defaults: { ...fixtureCatalog.defaults, task } });
assert.equal(parseCatalog(withTask("workhorse", { aliases })).defaults.task, "workhorse");
assert.equal(parseCatalog(withTask("sol")).defaults.task, "sol");
assert.equal("task" in parseCatalog(fixtureCatalog).defaults, false);
for (const bad of ["workhorse", "missing", 42, ""]) assert.throws(() => parseCatalog(withTask(bad)), /default task/);
const withFixer = (fixer: unknown, extra: Record<string, unknown> = {}) => ({ ...fixtureCatalog, ...extra, defaults: { ...fixtureCatalog.defaults, fixer } });
assert.equal(parseCatalog(withFixer("workhorse", { aliases })).defaults.fixer, "workhorse");
assert.equal(parseCatalog(withFixer("sol")).defaults.fixer, "sol");
assert.equal("fixer" in parseCatalog(fixtureCatalog).defaults, false);
for (const bad of ["workhorse", "missing", 42, ""]) assert.throws(() => parseCatalog(withFixer(bad)), /default fixer/);
assert.throws(() => parseCatalog({ ...fixtureCatalog, defaults: { ...fixtureCatalog.defaults, other: "opus" } }), /unknown default/);
configureModels(withAliases(aliases));
assert.deepEqual(modelAliases(), Object.entries(aliases));
assert.deepEqual(modelAlias("the bearded one"), aliases["the bearded one"]);
assert.equal(modelAlias("Workhorse"), undefined);
assert.equal(modelAlias("constructor"), undefined);
assert.throws(() => configureModels(withAliases({ broken: { model: "gone", effort: "high" } })));
assert.deepEqual(modelAlias("workhorse"), aliases.workhorse);
assert.deepEqual(targetPick(), defaultPick("opus"));
assert.deepEqual(targetPick("sol"), defaultPick("sol"));
configureModels(withAliases(aliases));
assert.deepEqual(targetPick("the bearded one"), aliases["the bearded one"]);
assert.throws(() => targetPick("missing"), /unknown model/);
configureModels(fixtureCatalog);
assert.deepEqual(modelAliases(), []);
console.log("ok   model catalog, effort bounds, aliases, launch defaults, and task metadata validation");
