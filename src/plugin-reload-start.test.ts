import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-reload-start-")));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { loadPlugins, pluginsDir } = await import("./plugins.ts");
const { pluginReloader } = await import("./plugin-reload.ts");
const { harnesses } = await import("./harness-plugins.ts");

const dir = pluginsDir();
const folder = join(dir, "demo");
const harness = (label: string) => `export const harnessPlugin = { version: 1, resumeBy: "id", launch: () => ({ argv: [], env: {} }), matches: () => false,
  model: { id: "demo", label: ${JSON.stringify(label)}, efforts: ["low"], pattern: "demo", effortFlag: "--effort" } };\n`;

try {
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(dir, "..", "init.ts"), `export default passe => { passe.use("./plugins/demo"); };\n`);
  writeFileSync(join(folder, "index.ts"), `export { harnessPlugin } from "./harness.ts";\n`);
  writeFileSync(join(folder, "harness.ts"), harness("Before"));
  assert.equal(harnesses().get("demo")?.model.label, "Before");

  writeFileSync(join(folder, "harness.ts"), harness("After the update"));
  const started = pluginReloader(dir, { reloaded() {}, failed() {}, recovered() {} }).start();
  assert.equal(harnesses().get("demo")?.model.label, "After the update", "a harness updated at startup is ready while plugins are still being imported");
  await started;
  assert.deepEqual((await loadPlugins()).problems, []);
} finally {
  rmSync(home, { recursive: true, force: true });
}
