import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { chooseTabs, compilePanel, type PanelPlugin } from "./panels.ts";
import { parsePassConfig } from "./passe-config.ts";
import { loadPlugins } from "./plugins.ts";

const ids = (installed: PanelPlugin[], order?: string[]) => {
  const { tabs, problems } = chooseTabs(installed, order);
  return { tabs: tabs.map((tab) => `${tab.id}:${tab.plugin}`), problems };
};
const plugin = (name: string, id: string): PanelPlugin => ({ name, panel: { id, title: id }, panelFile: `/plugins/${name}/panel.ts` });

assert.deepEqual(ids([]), { tabs: ["activity:activity-tab"], problems: [] });
console.log("ok   with nothing installed, only Activity is present");

assert.deepEqual(ids([plugin("later", "inbox"), plugin("notes", "notes"), plugin("alerts", "alerts")]).tabs,
  ["activity:activity-tab", "inbox:later", "notes:notes", "alerts:alerts"]);
console.log("ok   optional tabs follow Activity in plugin order");

const installedActivity = plugin("activity-tab", "activity");
assert.equal(chooseTabs([installedActivity]).tabs[0].file, installedActivity.panelFile);
assert.deepEqual(ids([installedActivity, plugin("custom", "activity")]), { tabs: ["activity:custom"], problems: [] });

const clash = ids([plugin("one", "inbox"), plugin("two", "inbox"), plugin("three", "extra"), plugin("four", "extra")]);
assert.deepEqual(clash.tabs, ["activity:activity-tab"]);
assert.deepEqual(clash.problems, [
  'more than one plugin provides the "inbox" tab: one, two.',
  'more than one plugin provides the "extra" tab: three, four.',
]);
console.log("ok   two plugins with one tab ID are named, the default stays and a new ID is left out");

assert.deepEqual(ids([plugin("notes", "notes")], ["notes", "activity", "missing"]), {
  tabs: ["notes:notes", "activity:activity-tab"],
  problems: ['tabs in passe.json names "missing", which no plugin provides.'],
});
console.log("ok   the tabs setting orders the tabs, drops the rest and names IDs nobody provides");

assert.deepEqual(parsePassConfig({ tabs: ["inbox", "activity"] }).tabs, ["inbox", "activity"]);
assert.equal(parsePassConfig({}).tabs, undefined);
for (const bad of ["inbox", ["inbox", "inbox"], ["Inbox"], [1]]) assert.throws(() => parsePassConfig({ tabs: bad }), /tabs must be a list of distinct tab IDs/);
console.log("ok   passe.json accepts tabs as a list of distinct tab IDs and refuses anything else");

const home = mkdtempSync(join(tmpdir(), "passe-panels-"));
try {
  const out = join(home, "out");
  const source = join(home, "panel.ts");
  writeFileSync(source, "type Api = { count(n: number): void };\nexport function mount(element: HTMLElement, api: Api): void { api.count(1); }\n");
  const url = compilePanel(source, out);
  const code = readFileSync(fileURLToPath(url), "utf8");
  assert.doesNotMatch(code, /HTMLElement|type Api/);
  assert.match(code, /export function mount\(element\s*, api\s*\)/);
  assert.equal(compilePanel(source, out), url, "the same source gives the same file");
  writeFileSync(source, "export function mount(element: HTMLElement): void { element.textContent = 'changed'; }\n");
  assert.notEqual(compilePanel(source, out), url, "a changed source gives a new file, so the window loads it fresh");
  console.log("ok   a TypeScript panel is stripped of its types into a module file keyed by its content");

  writeFileSync(source, 'import type { PanelMount } from "passe/plugin-api";\nexport const mount: PanelMount = (element) => { element.textContent = "typed"; };\n');
  const typed = readFileSync(fileURLToPath(compilePanel(source, out)), "utf8");
  assert.doesNotMatch(typed, /import|plugin-api|PanelMount/);
  console.log("ok   a panel's import type of passe/plugin-api is stripped, so the window loads it without imports");

  const plugins = join(home, "plugins");
  const make = (name: string, index: string, panel?: string) => {
    mkdirSync(join(plugins, name), { recursive: true });
    writeFileSync(join(plugins, name, "package.json"), '{"type":"module"}\n');
    writeFileSync(join(plugins, name, "index.ts"), index);
    if (panel) writeFileSync(join(plugins, name, panel), "export function mount() {}\n");
  };
  make("good", 'export const panel = { id: "good", title: "good" };\n', "panel.js");
  make("no-file", 'export const panel = { id: "lonely", title: "lonely" };\n');
  make("bad-id", 'export const panel = { id: "Bad", title: "bad" };\n', "panel.ts");
  const loaded = await loadPlugins(plugins, (url) => import(url));
  const good = loaded.plugins.find((one) => one.name === "good")!;
  assert.equal(good.panel?.id, "good");
  assert.equal(good.panelFile, join(plugins, "good", "panel.js"));
  assert.equal(loaded.plugins.find((one) => one.name === "no-file")?.panel, undefined);
  assert.ok(loaded.problems.includes("plugin no-file: panel needs a panel.ts or panel.js beside index.ts."));
  assert.ok(loaded.problems.some((problem) => problem.startsWith("plugin bad-id: panel.id must be lowercase")));
  console.log("ok   the loader takes a panel with its panel file and names a panel without one or with a bad ID");
} finally {
  rmSync(home, { recursive: true, force: true });
}
