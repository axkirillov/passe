import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "passe-init-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { loadPlugins, pluginsDir, pluginsStamp } = await import("./plugins.ts");
const { worktreeHooks } = await import("./worktree-hooks.ts");

const plugins = pluginsDir();
const init = join(plugins, "..", "init.ts");
const folder = (dir: string, source: string) => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "index.ts"), source);
};
const names = async () => (await loadPlugins()).plugins.map(plugin => plugin.name).sort();

try {
  assert.deepEqual(await loadPlugins(), { plugins: [], problems: [] }, "no init.ts and no plugins folder load nothing");

  const config = join(plugins, "..", "config");
  folder(join(config, "merge"), `export const errorAction = { label: "Merge", run: () => ({ ok: true, note: "" }) };`);
  folder(join(home, "elsewhere", "usage"), `export const usage = { read: async () => ({ text: "", hasValues: false }), watch: () => ({ dispose() {} }) };`);
  writeFileSync(init, `export default function (passe) {
  if (passe.home !== ${JSON.stringify(join(plugins, ".."))}) throw new Error("Missing home");
  passe.use("./config/merge");
  passe.use(${JSON.stringify(join(home, "elsewhere", "usage"))});
}
`);
  const loaded = await loadPlugins();
  assert.deepEqual(loaded.problems, []);
  assert.deepEqual(loaded.plugins.map(plugin => [plugin.name, plugin.dir]), [["merge", join(config, "merge")], ["usage", join(home, "elsewhere", "usage")]]);
  assert.ok(loaded.plugins[0].errorAction, "a folder from init.ts loads like an installed plugin");
  console.log("ok init.ts loads folders by relative or absolute path, named after the folder");

  const original = readFileSync(init, "utf8");
  folder(join(config, "actions"), `export function configure(settings) {
    return { errorAction: { label: settings.name, run: () => ({ ok: true, note: "" }) } };
  }`);
  writeFileSync(join(config, "actions", "settings.schema.json"), JSON.stringify({ type: "object", properties: { name: { type: "string" } } }));
  writeFileSync(init, 'export default passe => passe.use("./config/actions", { name: "Retry" });');
  const configured = await loadPlugins();
  assert.deepEqual(configured.problems, []);
  assert.equal(configured.plugins[0].errorAction?.label, "Retry");
  assert.equal(configured.plugins[0].settings?.configured, true);
  assert.deepEqual(configured.plugins[0].values, { name: "Retry" });
  writeFileSync(init, 'export default passe => passe.use("./config/actions", { name: 7 });');
  assert.match((await loadPlugins()).problems.join(" "), /init.ts: name/);
  writeFileSync(init, 'export default passe => passe.use("./config/merge", {});');
  assert.deepEqual((await loadPlugins()).plugins[0].values, {});
  folder(join(config, "invalid"), "export const configure = true;");
  writeFileSync(init, 'export default passe => passe.use("./config/invalid", {});');
  assert.match((await loadPlugins()).problems.join(" "), /configure/);
  writeFileSync(init, original);

  folder(join(plugins, "done"), `export const activity = { onReady() {} };`);
  folder(join(plugins, "merge"), `export const errorAction = { label: "Old", run: () => ({ ok: true, note: "" }) };`);
  const both = await loadPlugins();
  assert.deepEqual(both.plugins.map(plugin => plugin.name).sort(), ["done", "merge", "usage"], "the plugins folder still loads beside init.ts");
  assert.equal(both.plugins.find(plugin => plugin.name === "merge")?.errorAction?.label, "Merge", "init.ts wins over a plugins folder of the same name");
  assert.match(both.problems.join("\n"), /is also named merge; passe loads the one in init\.ts/);
  writeFileSync(join(plugins, "merge", ".passe-plugin.json"), JSON.stringify({ kind: "local", source: "/src/merge" }));
  const overridden = await loadPlugins();
  assert.deepEqual(overridden.problems, []);
  assert.equal(overridden.plugins.find(plugin => plugin.name === "merge")?.errorAction?.label, "Merge");
  rmSync(join(plugins, "merge"), { recursive: true });
  console.log("ok the plugins folder still loads, and init.ts wins a name clash");

  writeFileSync(init, `export default function (passe) {
  passe.use("./config/merge");
  passe.use("./config/missing");
  passe.use("./other/merge");
}
`);
  folder(join(plugins, "..", "other", "merge"), `export const errorAction = { label: "Other", run: () => ({ ok: true, note: "" }) };`);
  const odd = await loadPlugins();
  assert.deepEqual(odd.plugins.map(plugin => plugin.name).sort(), ["done", "merge"]);
  assert.match(odd.problems.join("\n"), /use\("\.\/config\/missing"\) has no index\.ts/);
  assert.match(odd.problems.join("\n"), /use\("\.\/other\/merge"\) repeats the name merge; passe loads the first/);
  console.log("ok init.ts reports a missing folder and a repeated name");

  writeFileSync(init, `export default function (passe) {
  passe.use("./config/merge");
  throw new Error("typo on line 3");
}
`);
  const thrown = await loadPlugins();
  assert.deepEqual(thrown.plugins.map(plugin => plugin.name).sort(), ["done"], "a failed script cannot leave a partial configuration");
  assert.match(thrown.problems.join("\n"), /init\.ts did not run: typo on line 3/);
  writeFileSync(init, `export const use = 1;\n`);
  const noDefault = await loadPlugins();
  assert.deepEqual(noDefault.plugins.map(plugin => plugin.name), ["done"]);
  assert.match(noDefault.problems.join("\n"), /init\.ts must export a default function that takes passe/);
  console.log("ok a failing init.ts is a problem, and the plugins folder still loads");

  writeFileSync(init, `export default async function (passe) { passe.use("./config/merge"); }\n`);
  assert.match((await loadPlugins()).problems.join("\n"), /default function must not be async/);

  writeFileSync(init, `export default function (passe) { passe.use("./config/merge"); }\n`);
  assert.deepEqual(await names(), ["done", "merge"]);
  writeFileSync(join(config, "merge", "worktree-hook.ts"), `export function worktreeReady() {}\n`);
  assert.deepEqual(worktreeHooks(plugins).map(hook => hook.plugin), ["merge"], "entry files beside index.ts load from init.ts folders too");
  console.log("ok sync loaders such as worktree hooks see init.ts folders");
  const before = pluginsStamp();
  assert.match(before, /^init:/);
  assert.match(before, /merge:/, "the stamp covers folders init.ts used");
  const later = new Date(Date.now() + 5000);
  utimesSync(join(config, "merge", "index.ts"), later, later);
  const touched = pluginsStamp();
  assert.notEqual(touched, before, "editing a used folder changes the stamp");
  utimesSync(init, later, later);
  assert.notEqual(pluginsStamp(), touched, "editing init.ts changes the stamp");
  console.log("ok the plugin stamp follows init.ts and the folders it uses");
} finally {
  rmSync(home, { recursive: true, force: true });
}
