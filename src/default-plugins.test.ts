import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "passe-defaults-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { defaultsSource, prepareDefaults, starterDefaults, starterInit } = await import("./default-plugins.ts");
const { readInstallMeta, updatePlugins } = await import("./plugin-install.ts");
const { pluginFolders } = await import("./init-script.ts");

const config = join(home, "config");
const plugins = join(config, "plugins");
const init = join(config, "init.ts");
const shipped = (root: string, version: string) => {
  for (const name of [...starterDefaults, "tmux"]) {
    mkdirSync(join(root, name), { recursive: true });
    writeFileSync(join(root, name, "index.ts"), `export const version = "${version}";\n`);
  }
};

try {
  const local = join(home, "checkout", "plugins");
  shipped(local, "local");
  assert.deepEqual(defaultsSource(join(home, "checkout", "dist"), "abc"), { kind: "local", dir: local }, "a checkout installs from its own plugins folder");
  assert.deepEqual(defaultsSource(join(home, "app", "dist"), "abc"), { kind: "git", url: "https://github.com/axkirillov/passe.git", commit: "abc" }, "an app without plugins downloads them at its commit");

  const first = prepareDefaults(plugins, init, { kind: "local", dir: local });
  assert.equal(first.wroteStarter, true);
  assert.equal(readFileSync(init, "utf8"), starterInit());
  assert.deepEqual(first.installed.sort(), [...starterDefaults].sort());
  assert.deepEqual(first.problems, []);
  assert.deepEqual(pluginFolders(plugins, init).folders.map(folder => folder.name), [...starterDefaults], "the starter loads what it installed");
  console.log("ok a missing init.ts gets the starter, and its defaults are installed");

  writeFileSync(init, 'export default function () { throw new Error("broken"); }');
  const recovered = pluginFolders(plugins, init);
  assert.deepEqual(recovered.folders.map(folder => folder.name), starterDefaults);
  assert.match(recovered.problems.join(" "), /broken.*starter defaults/);
  assert.match(readFileSync(init, "utf8"), /broken/, "a broken script stays available for repair");
  writeFileSync(init, starterInit());
  writeFileSync(join(local, "activity-tab", "panel.ts"), "export function mount() {}");
  updatePlugins("activity-tab", { dir: plugins });
  assert.equal(readInstallMeta(join(plugins, "activity-tab"))?.managedByInit, true);
  assert.ok(existsSync(join(plugins, "activity-tab", "panel.ts")));
  const again = prepareDefaults(plugins, init, { kind: "local", dir: local });
  assert.deepEqual(again, { wroteStarter: false, installed: [], updated: [], problems: [] }, "nothing happens when all is there");
  console.log("ok a second launch changes nothing");

  writeFileSync(init, `export default function (passe) {\n  passe.use("./plugins/line");\n  passe.use("./plugins/tmux");\n  passe.use("./plugins/nonesuch");\n  passe.use("./mine/line");\n}\n`);
  mkdirSync(join(plugins, "manual"));
  writeFileSync(join(plugins, "manual", "index.ts"), "export {};");
  const named = prepareDefaults(plugins, init, { kind: "local", dir: local });
  assert.deepEqual(named.installed, ["tmux"], "an optional plugin named by path is installed too");
  assert.deepEqual(pluginFolders(plugins, init).folders.map(f => f.name), ["line", "tmux", "manual"]);
  assert.ok(existsSync(join(plugins, "expo", "index.ts")), "removing a path disables the default but keeps its files");
  mkdirSync(join(plugins, "protected"));
  mkdirSync(join(local, "protected"));
  writeFileSync(join(local, "protected", "index.ts"), "export {};");
  writeFileSync(join(plugins, "protected", "notes.md"), "keep");
  writeFileSync(init, starterInit(["protected"]));
  assert.match(prepareDefaults(plugins, init, { kind: "local", dir: local }).problems.join("\n"), /contains files/);
  assert.equal(readFileSync(join(plugins, "protected", "notes.md"), "utf8"), "keep");
  assert.match(named.problems.join("\n"), /passe ships no plugin named nonesuch/);
  assert.ok(!existsSync(join(config, "mine", "line")), "a folder outside the plugins folder is never filled in");
  console.log("ok only folders in the plugins folder that passe ships are installed");

  rmSync(plugins, { recursive: true });
  writeFileSync(init, starterInit());
  const fetched: string[] = [];
  const fetch = (url: string, commit: string | undefined, target: string) => {
    fetched.push(`${url}@${commit}`);
    shipped(join(target, "plugins"), commit ?? "head");
    return commit ?? "head";
  };
  const url = "https://github.com/axkirillov/passe.git";
  const prompt = join(plugins, "line", "prompt.md");
  mkdirSync(join(plugins, "line"), { recursive: true });
  writeFileSync(join(plugins, "line", "plugin.json"), '{"prompt":"prompt.md"}');
  writeFileSync(prompt, "Before installation");
  const downloaded = prepareDefaults(plugins, init, { kind: "git", url, commit: "one" }, fetch);
  assert.deepEqual(downloaded.installed.sort(), [...starterDefaults].sort());
  assert.deepEqual(fetched, [`${url}@one`], "one download serves every default");
  const meta = readInstallMeta(join(plugins, "line"));
  assert.deepEqual([meta?.kind, meta?.source, meta?.subpath, meta?.commit], ["git", url, "plugins/line", "one"]);
  assert.deepEqual(prepareDefaults(plugins, init, { kind: "git", url, commit: "one" }, fetch).updated, [], "the same build does not download again");
  assert.equal(fetched.length, 1);
  assert.equal(readFileSync(prompt, "utf8"), "Before installation");
  writeFileSync(prompt, "After installation");
  console.log("ok an app downloads its defaults once, at its own commit");

  writeFileSync(join(plugins, "line", "plugin.json"), `{"pane":{"side":"right"}}\n`);
  writeFileSync(join(plugins, "expo", "index.ts"), `export const version = "edited";\n`);
  const updated = prepareDefaults(plugins, init, { kind: "git", url, commit: "two" }, fetch);
  assert.deepEqual(updated.updated.sort(), starterDefaults.filter(name => name !== "expo").sort(), "a new build updates its defaults");
  assert.match(readFileSync(join(plugins, "line", "index.ts"), "utf8"), /"two"/);
  assert.equal(readFileSync(join(plugins, "line", "plugin.json"), "utf8"), `{"pane":{"side":"right"}}\n`, "settings survive an update");
  assert.equal(readFileSync(prompt, "utf8"), "After installation");
  assert.match(updated.problems.join("\n"), /could not update expo: .*edited in place/);
  assert.match(readFileSync(join(plugins, "expo", "index.ts"), "utf8"), /edited/, "an edited default is left alone");
  console.log("ok a new build updates its defaults, keeps settings, and leaves edited ones alone");

  const packaged = join(home, "packaged");
  const bundle = join(packaged, "default-plugins");
  const ship = (version: string, changed: string) => {
    shipped(bundle, version);
    writeFileSync(join(bundle, "trees"), [...starterDefaults].map(name => `${name} ${name === changed ? version : "same"}`).join("\n") + "\n");
  };
  ship("four", "line");
  assert.deepEqual(defaultsSource(join(packaged, "dist"), "four"), { kind: "git", url, commit: "four", shipped: bundle }, "a packaged app installs the defaults it carries");
  const never = () => { throw new Error("downloaded"); };
  const carried = prepareDefaults(plugins, init, { kind: "git", url, commit: "four", shipped: bundle }, never);
  assert.deepEqual(carried.updated.sort(), starterDefaults.filter(name => name !== "expo").sort());
  assert.doesNotMatch(carried.problems.join("\n"), /downloaded/);
  const carriedMeta = readInstallMeta(join(plugins, "line"));
  assert.deepEqual([carriedMeta?.kind, carriedMeta?.source, carriedMeta?.commit, carriedMeta?.tree], ["git", url, "four", "four"]);
  ship("five", "line");
  assert.deepEqual(prepareDefaults(plugins, init, { kind: "git", url, commit: "five", shipped: bundle }, never).updated, ["line"], "only a default that changed is written again");
  assert.match(readFileSync(join(plugins, "line", "index.ts"), "utf8"), /"five"/);
  assert.equal(readFileSync(prompt, "utf8"), "After installation");
  console.log("ok a packaged app needs no download and rewrites only changed defaults");

  const offline = prepareDefaults(plugins, init, { kind: "git", url, commit: "three" }, () => { throw new Error("no network"); });
  assert.match(offline.problems.join("\n"), /could not download .*no network/);
  console.log("ok a failed download is a problem, not a crash");
} finally {
  rmSync(home, { recursive: true, force: true });
}
