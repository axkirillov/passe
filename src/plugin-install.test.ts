import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ts from "typescript";

const home = mkdtempSync(join(tmpdir(), "passe-plugin-install-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude");

const { discoverPluginsIn, installPlugins, listInstalledPlugins, parsePluginSource, readInstallMeta, removePlugin, updatePlugins } = await import("./plugin-install.ts");
const { pluginsDir } = await import("./plugins.ts");

const sources = join(home, "sources");

try {
  assert.deepEqual(parsePluginSource("axkirillov/passe-plugins"), { kind: "git", url: "https://github.com/axkirillov/passe-plugins.git" });
  assert.deepEqual(parsePluginSource("axkirillov/passe-plugins/merge"), { kind: "git", url: "https://github.com/axkirillov/passe-plugins.git", subpath: "merge" });
  assert.deepEqual(parsePluginSource("https://github.com/axkirillov/passe-plugins.git#fixer"), { kind: "git", url: "https://github.com/axkirillov/passe-plugins.git", subpath: "fixer" });
  assert.deepEqual(parsePluginSource("./local"), { kind: "local", path: join(process.cwd(), "local") });
  assert.throws(() => parsePluginSource("not a source!"), /cannot resolve plugin source/);
  console.log("ok source parser handles local paths, git URLs, and GitHub shorthand");

  const repo = join(sources, "passe-plugins");
  mkdirSync(join(repo, "fixer"), { recursive: true });
  writeFileSync(join(repo, "fixer", "index.ts"), `export const errorAction = { label: "fix", key: "f", run: () => ({ ok: false, why: "x" }) };\n`);
  writeFileSync(join(repo, "fixer", "plugin.json"), JSON.stringify({ model: "default-model" }));
  writeFileSync(join(repo, "fixer", "index.test.ts"), "throw new Error('tests are not copied');\n");

  mkdirSync(join(repo, "merge", "skills", "merge"), { recursive: true });
  writeFileSync(join(repo, "merge", "index.ts"), `export const cli = { name: "merge", summary: "ask to merge", run: () => 0 };\n`);
  writeFileSync(join(repo, "merge", "skills", "merge", "SKILL.md"), "# merge\n");

  mkdirSync(join(repo, "error-ledger"), { recursive: true });
  writeFileSync(join(repo, "error-ledger", "index.ts"), `export const activity = { onReady: () => {} };\n`);

  mkdirSync(join(repo, "line-keys"), { recursive: true });
  writeFileSync(join(repo, "line-keys", "index.ts"), `export const lineButton = { group: "working", label: "Keys", run: () => ({ ok: true, note: "" }) };\n`);

  assert.deepEqual(discoverPluginsIn(repo).map((one) => one.name), ["error-ledger", "fixer", "line-keys", "merge"]);
  assert.deepEqual(discoverPluginsIn(join(repo, "merge")).map((one) => one.name), ["merge"]);
  assert.throws(() => discoverPluginsIn(repo, ["missing"]), /not found/);

  const cache = "scripts/__pycache__";
  const bytecode = "scripts/helper.pyc";
  mkdirSync(join(repo, "fixer", cache), { recursive: true });
  writeFileSync(join(repo, "fixer", cache, "helper.cpython-313.pyc"), "cached");
  writeFileSync(join(repo, "fixer", bytecode), "cached");

  const installed = installPlugins(repo);
  assert.deepEqual(installed.map((one) => ({ name: one.name, updated: one.updated })), [
    { name: "error-ledger", updated: false },
    { name: "fixer", updated: false },
    { name: "line-keys", updated: false },
    { name: "merge", updated: false },
  ]);
  assert.equal(existsSync(join(pluginsDir(), "fixer", "index.test.ts")), false, "test files are excluded from installed plugins");
  assert.equal(JSON.parse(readFileSync(join(pluginsDir(), "fixer", "package.json"), "utf8")).type, "module", "installed plugins get type module");
  assert.equal(existsSync(join(pluginsDir(), "merge", ".claude-plugin", "plugin.json")), true, "plugins with skills get a Claude plugin manifest");
  const [api] = JSON.parse(readFileSync(join(pluginsDir(), "fixer", "tsconfig.json"), "utf8")).compilerOptions.paths["passe/plugin-api"];
  assert.equal(existsSync(api), true, "installed plugins get a tsconfig that finds passe's plugin API");
  assert.deepEqual(ts.preProcessFile(readFileSync(api, "utf8")).importedFiles, [], "the packaged app ships plugin-api.ts on its own");
  assert.equal(readInstallMeta(join(pluginsDir(), "fixer"))?.source, join(repo, "fixer"));
  console.log("ok installing a local multi-plugin repo copies plugins, generates manifests, and skips tests");

  writeFileSync(join(pluginsDir(), "fixer", "plugin.json"), JSON.stringify({ model: "user-model" }));
  writeFileSync(join(repo, "fixer", "index.ts"), `export const errorAction = { label: "mend", key: "f", run: () => ({ ok: false, why: "x" }) };\n`);
  const fixerDir = join(pluginsDir(), "fixer");
  assert.equal(existsSync(join(fixerDir, cache)), false);
  assert.equal(existsSync(join(fixerDir, bytecode)), false);
  mkdirSync(join(fixerDir, cache), { recursive: true });
  writeFileSync(join(fixerDir, cache, "helper.cpython-314.pyc"), "generated");
  writeFileSync(join(fixerDir, bytecode), "generated");
  const metadata = join(fixerDir, ".passe-plugin.json");
  const previous = JSON.parse(readFileSync(metadata, "utf8"));
  previous.files[cache + "/old.cache"] = "legacy";
  previous.files["old.pyc"] = "legacy";
  writeFileSync(metadata, JSON.stringify(previous));

  const refreshed = updatePlugins("fixer");
  assert.equal(existsSync(join(fixerDir, cache)), false);
  assert.equal(existsSync(join(fixerDir, bytecode)), false);
  assert.deepEqual(refreshed.map((one) => ({ name: one.name, updated: one.updated })), [{ name: "fixer", updated: true }]);
  assert.equal(JSON.parse(readFileSync(join(pluginsDir(), "fixer", "plugin.json"), "utf8")).model, "user-model", "updating preserves existing plugin.json settings");
  assert.match(readFileSync(join(pluginsDir(), "fixer", "index.ts"), "utf8"), /label: "mend"/);
  console.log("ok updating a local plugin refreshes code and keeps plugin.json");

  const schema = { type: "object", additionalProperties: false, properties: { model: { type: "string" }, drivers: { type: "object" } } };
  writeFileSync(join(repo, "fixer", "settings.schema.json"), JSON.stringify(schema));
  writeFileSync(join(pluginsDir(), "fixer", "plugin.json"), JSON.stringify({ model: "user-model", drivers: {} }));
  updatePlugins("fixer");
  writeFileSync(join(repo, "fixer", "settings.schema.json"), JSON.stringify({ ...schema, properties: { model: { type: "string" } } }));
  writeFileSync(join(repo, "fixer", "index.ts"), `export const errorAction = { label: "patch", key: "f", run: () => ({ ok: false, why: "x" }) };\n`);
  assert.throws(() => updatePlugins("fixer"), /kept plugin\.json of "fixer" does not fit the new build: .*drivers.*unchanged/);
  assert.match(readFileSync(join(pluginsDir(), "fixer", "index.ts"), "utf8"), /label: "mend"/, "a misfit keeps the old build");
  assert.equal(readdirSync(pluginsDir()).some((entry) => entry.startsWith(".installing-")), false);
  writeFileSync(join(pluginsDir(), "fixer", "plugin.json"), JSON.stringify({ model: "user-model" }));
  updatePlugins("fixer");
  assert.match(readFileSync(join(pluginsDir(), "fixer", "index.ts"), "utf8"), /label: "patch"/);
  console.log("ok an update whose new settings schema rejects the kept plugin.json keeps the old build");

  writeFileSync(join(pluginsDir(), "fixer", "index.ts"), `export const errorAction = { label: "local", key: "f", run: () => ({ ok: false, why: "x" }) };\n`);
  writeFileSync(join(pluginsDir(), "fixer", "extra.ts"), "export {};\n");
  assert.throws(() => updatePlugins("fixer"), /"fixer" was edited in place \(extra\.ts, index\.ts\).*--force/);
  assert.match(readFileSync(join(pluginsDir(), "fixer", "index.ts"), "utf8"), /label: "local"/);
  updatePlugins("fixer", { force: true });
  assert.match(readFileSync(join(pluginsDir(), "fixer", "index.ts"), "utf8"), /label: "patch"/);
  assert.equal(existsSync(join(pluginsDir(), "fixer", "extra.ts")), false);
  writeFileSync(join(pluginsDir(), "fixer", "plugin.json"), JSON.stringify({ model: "other-model" }));
  updatePlugins("fixer");
  console.log("ok an update refuses to replace files edited in place unless forced, and settings edits do not count");

  const listed = await listInstalledPlugins();
  assert.deepEqual(listed.problems, []);
  assert.deepEqual(listed.plugins.map((one) => ({ name: one.name, provides: one.provides })), [
    { name: "claude", provides: ["harness"] },
    { name: "error-ledger", provides: ["activity"] },
    { name: "fixer", provides: ["errorAction (patch)"] },
    { name: "line-keys", provides: ["lineButton"] },
    { name: "merge", provides: ["cli (passe merge)", "skills"] },
  ]);

  installPlugins("./plugins/line");
  assert.deepEqual((await listInstalledPlugins()).plugins.find(plugin => plugin.name === "line")?.provides, ["pane (right, 380px)", "line"]);
  removePlugin("line");

  installPlugins("./plugins/waiting");
  assert.deepEqual((await listInstalledPlugins()).plugins.find(plugin => plugin.name === "waiting")?.provides, ["waiting (replaces the default)"]);
  const { initWaiting } = await import("./waiting-load.ts");
  const { waitingPage, waiting, useWaiting } = await import("./waiting.ts");
  assert.deepEqual((await initWaiting()).problems, []);
  assert.equal(waiting()?.cli?.name, "schedule");
  assert.equal(waitingPage(), undefined, "a copy of the bundled plugin uses the compiled card shipped with Passe");
  useWaiting(undefined);
  removePlugin("waiting");

  let clones = 0;
  const fakeClone = (_url: string, targetDir: string) => {
    clones++;
    cpSync(repo, targetDir, { recursive: true });
  };
  const gitInstalled = installPlugins("axkirillov/passe-plugins", ["fixer", "merge"], { clone: fakeClone });
  assert.equal(clones, 1);
  assert.equal(gitInstalled.length, 2);
  assert.deepEqual(readInstallMeta(join(pluginsDir(), "merge"))?.subpath, "merge");
  clones = 0;
  updatePlugins(undefined, { clone: fakeClone });
  assert.equal(clones, 1, "updating multiple plugins from the same git repo clones once");
  console.log("ok git installs and grouped updates clone once per repository");

  removePlugin("fixer");
  assert.equal(existsSync(join(pluginsDir(), "fixer")), false);
  assert.throws(() => removePlugin("fixer"), /not installed/);
  console.log("ok removing a plugin deletes its installed folder");
} finally {
  rmSync(home, { recursive: true, force: true });
}
