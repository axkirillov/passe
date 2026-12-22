import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-reload-")));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { loadPlugins, pluginsDir, pluginsStamp } = await import("./plugins.ts");
const { pluginReloader } = await import("./plugin-reload.ts");
const { harnesses } = await import("./harness-plugins.ts");
const { worktreeHooks } = await import("./worktree-hooks.ts");

const dir = pluginsDir();
const base = join(dir, "..");
let edits = 0;
const write = (path: string, text: string) => {
  mkdirSync(join(base, path, ".."), { recursive: true });
  writeFileSync(join(base, path), `${text}\n//${"-".repeat(++edits)}\n`);
};
const harness = (label: string) => `import { launch } from "./launch.ts";
export const harnessPlugin = { version: 1, resumeBy: "id", launch, matches: () => false,
  model: { id: "demo", label: ${JSON.stringify(label)}, efforts: ["low"], pattern: "demo", effortFlag: "--effort" } };`;
const word = (value: string) => `export const word: string = ${JSON.stringify(value)};`;
const label = async (name = "demo") => (await loadPlugins()).plugins.find(plugin => plugin.name === name)?.errorAction?.label;

write("init.ts", `export { default } from "./config/init.ts";`);
write("config/init.ts", `export default passe => { passe.use("./config/demo"); };`);
write("config/shared/word.ts", word("one"));
write("config/demo/index.ts", `import { word } from "../shared/word.ts"; export const errorAction = { label: word, run: () => ({ ok: true, note: "" }) };`);
write("config/demo/launch.ts", `export const launch = () => ({ argv: ["one"], env: {} });`);
write("config/demo/harness.ts", harness("One"));
write("config/demo/hook.ts", `export const seen: string[] = [];`);
write("config/demo/worktree-hook.ts", `import { createRequire } from "node:module";
export function worktreeReady(event) { event.into.push(createRequire(import.meta.url)("../shared/word.ts").word); }`);
write("plugins/still/index.ts", `export const box = { count: 0 }; export const errorAction = { label: "still", run: () => ({ ok: true, note: String(++box.count) }) };`);
write("plugins/broken/index.ts", `import "./missing.ts";`);

const reloads: { folders: string[]; code: boolean }[] = [];
const failures: string[][] = [];
let recoveries = 0;
const reloader = pluginReloader(dir, {
  reloaded: ({ folders, code }) => { reloads.push({ folders: [...folders].sort(), code }); },
  failed: problems => { failures.push(problems); },
  recovered: () => { recoveries++; },
});
const settle = async () => { for (let i = 0; i < 3; i++) await reloader.poll(); };
const nestedWord = () => {
  const into: string[] = [];
  for (const hook of worktreeHooks(dir)) hook.worktreeReady({ into } as never);
  return into;
};

try {
  await reloader.start();
  await settle();
  assert.equal(reloads.length, 0, "nothing reloads while no file changes");
  assert.equal(await label(), "one");
  assert.equal(harnesses().get("demo")?.model.label, "One");
  const still = (await loadPlugins()).plugins.find(plugin => plugin.name === "still")!.errorAction;

  write("config/shared/word.ts", word("two"));
  write("config/demo/launch.ts", `export const launch = () => ({ argv: ["two"], env: {} });`);
  assert.equal(await label(), "one", "an edit does not reach running code before the reload");
  const stamp = pluginsStamp();
  await reloader.poll();
  assert.equal(reloads.length, 0, "a reload waits until the files stay the same for one check");
  await settle();
  assert.equal(reloads.length, 1);
  assert.deepEqual(reloads[0], { folders: [join(base, "config", "demo")], code: true });
  assert.notEqual(pluginsStamp(), stamp);
  assert.equal(await label(), "two", "a file outside every plugin folder reloads too");
  assert.deepEqual(harnesses().get("demo")?.launch({} as never).argv, ["two"], "entry files see their new helpers");
  assert.deepEqual(nestedWord(), ["two"], "createRequire inside a plugin sees the new file");
  assert.equal((await loadPlugins()).plugins.find(plugin => plugin.name === "still")!.errorAction, still, "an unchanged plugin keeps its objects");
  assert.equal(failures.length, 0, "a plugin that was already broken does not block a reload");
  console.log("ok   a reload replaces changed plugin code and leaves the rest alone");

  write("config/demo/launch.ts", `export const launch = ;`);
  await settle();
  assert.equal(failures.length, 1);
  assert.match(failures[0].join("\n"), /Harnesses did not load/);
  await settle();
  assert.equal(failures.length, 1, "the same broken files are tried once");
  assert.equal(await label(), "two");
  assert.deepEqual(harnesses().get("demo")?.launch({} as never).argv, ["two"], "the previous code stays in use");
  assert.deepEqual(nestedWord(), ["two"]);
  write("config/demo/launch.ts", `export const launch = () => ({ argv: ["three"], env: {} });`);
  await settle();
  assert.equal(recoveries, 1);
  assert.deepEqual(harnesses().get("demo")?.launch({} as never).argv, ["three"]);
  console.log("ok   broken code is reported and the previous code stays in use");

  write("config/init.ts", `export default passe => { throw new Error("half written"); };`);
  await settle();
  assert.match(failures.at(-1)!.join("\n"), /half written/);
  assert.equal(await label(), "two", "a failing init.ts does not fall back to the starter defaults");
  write("elsewhere/extra/index.ts", `export const errorAction = { label: "extra", run: () => ({ ok: true, note: "" }) };`);
  write("config/init.ts", `export default passe => { passe.use("./config/demo"); passe.use("./elsewhere/extra"); };`);
  await settle();
  assert.equal(await label("extra"), "extra", "a file that init.ts imports is watched");
  console.log("ok   init.ts and the files it imports reload");

  const before = reloads.length;
  write("elsewhere/extra/page.html", "<p>new</p>");
  await settle();
  assert.deepEqual(reloads.slice(before), [{ folders: [join(base, "elsewhere", "extra")], code: false }], "a page change reloads pages only");
  write("plugins/still/plugin.json", "{}");
  await settle();
  assert.equal(reloads.length, before + 1, "settings are not code");
  console.log("ok   pages reload without loading the code again");

  write("config/shared/word.ts", word("on disk only"));
  const seen = await new Promise((resolve, reject) => {
    const worker = new Worker(`import(${JSON.stringify(new URL("./plugins.ts", import.meta.url).href)}).then(async plugins => {
      const loaded = await plugins.loadPlugins();
      require("node:worker_threads").parentPort.postMessage(loaded.plugins.map(plugin => plugin.errorAction?.label));
    });`, { eval: true });
    worker.on("message", resolve);
    worker.on("error", reject);
  });
  assert.deepEqual(seen, ["two", "extra", "still"], "a worker loads the code the window uses, not the files on disk");
  console.log("ok   workers load the window's plugin code");
} finally {
  rmSync(home, { recursive: true, force: true });
}
