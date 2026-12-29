import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import "./fixture-workflow-host.ts";
import "./fixture-catalog.ts";
import assert from "node:assert/strict";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import { roundReader } from "./round-reader.ts";

const home = fs.mkdtempSync(join(tmpdir(), "passe-round-inventory-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi");
const { roundDir, roundIds, tasksHome, workflowsDir } = await import("./paths.ts");
const { plantWorkflows } = await import("./fixture-workflows.ts");
fs.mkdirSync(workflowsDir(), { recursive: true });
plantWorkflows(workflowsDir());
const { readRoundInventory } = await import("./round-inventory.ts");
const { verdict } = await import("./expo.ts");
const { pluginsDir } = await import("./plugins.ts");
const W = await import("../plugins/workflows/workflow-run.ts");
const { snapshot } = await import("../plugins/workflows/workflow.ts");
const original = fs.readdirSync;
const originalStat = fs.statSync;
let listings = 0;
let denied: string | undefined;
let statDenied: string | undefined;
Object.defineProperty(fs, "readdirSync", { value: (path: string, ...args: unknown[]) => {
  if (path === denied) throw Object.assign(new Error("inventory denied"), { code: "EACCES" });
  if (path === tasksHome()) listings++;
  return Reflect.apply(original, fs, [path, ...args]);
} });
Object.defineProperty(fs, "statSync", { value: (path: string, ...args: unknown[]) => {
  if (path === statDenied) throw Object.assign(new Error("round denied"), { code: "EACCES" });
  return Reflect.apply(originalStat, fs, [path, ...args]);
} });
syncBuiltinESMExports();
const reader = roundReader(join(home, "round-worker.cjs"));
function round(id: string) { const dir = roundDir(id); fs.mkdirSync(dir, { recursive: true }); return dir; }
try {
  assert.deepEqual(await readRoundInventory(), { workflows: [], expos: [], routedExpos: [] });
  const running = W.create(round("active"), join(home, "log"), snapshot("feature"));
  running.status = "running";
  W.persist(running);
  const orchestrated = round("orchestrated");
  const expo = { pid: 4242, sessionId: "expo-one", started: 1000, cwd: "/tmp/expo-tree" };
  fs.writeFileSync(join(orchestrated, "expo.json"), JSON.stringify(expo));
  fs.writeFileSync(join(round("bad-workflow"), "workflow-state.json"), "not json");
  fs.writeFileSync(join(round("bad-expo"), "expo.json"), "not json");
  fs.mkdirSync(join(tasksHome(), "no-round"));
  listings = 0;
  const inventory = await readRoundInventory();
  assert.equal(listings, 1, "workflow and expo discovery share one directory listing");
  assert.deepEqual(inventory.expos, [{ ...expo, agent: "claude", dir: orchestrated, hostPhase: null }]);
  assert.equal(inventory.workflows.length, 2);
  assert.deepEqual(inventory.workflows.find(run => run.id === "active"), running);
  assert.equal(inventory.workflows.find(run => run.id === "bad-workflow")?.status, "blocked");
  denied = tasksHome();
  await assert.rejects(readRoundInventory, /inventory denied/);
  assert.deepEqual(roundIds(), [], "existing tolerant callers retain their behavior");
  denied = undefined;
  statDenied = running.round;
  await assert.rejects(readRoundInventory, /round denied/);
  assert.ok(!roundIds().includes("active"));
  statDenied = undefined;

  const { installPlugins } = await import("./plugin-install.ts");
  installPlugins(join(process.cwd(), "plugins"), ["workflows"]);
  await build({ entryPoints: [new URL("./round-worker.ts", import.meta.url).pathname], bundle: true,
    platform: "node", format: "cjs", target: "node22", outfile: join(home, "round-worker.cjs"), logLevel: "silent" });
  assert.deepEqual(await reader.read(), inventory, "the real bundled worker returns the same inventory");
  running.status = "completed";
  W.persist(running);
  fs.writeFileSync(join(orchestrated, "worktree"), "routed");
  const created = W.create(round("new"), join(home, "log-new"), snapshot("feature"));
  fs.rmSync(roundDir("bad-workflow"), { recursive: true });
  const changed = await reader.read();
  assert.equal(changed.workflows.length, 2);
  assert.equal(changed.workflows.find(run => run.id === "active")?.status, "completed");
  assert.deepEqual(changed.workflows.find(run => run.id === "new"), created);
  assert.deepEqual(changed.expos, []);

  const plugin = join(pluginsDir(), "probe");
  fs.mkdirSync(plugin, { recursive: true });
  fs.writeFileSync(join(plugin, "index.ts"), "");
  fs.writeFileSync(join(plugin, "package.json"), '{"type":"module"}');
  fs.writeFileSync(join(plugin, "multiplexer.ts"), `
    import { isMainThread } from "node:worker_threads";
    export const multiplexerPlugin = { id: "probe", version: 1, create: () => ({
      kind: "run", allocate() {}, launch() {}, stop() {}, attach() {},
      inspect() { return { phase: isMainThread ? "ready" : "ended" }; }
    }) };`);
  const hosted = round("hosted");
  const saveHost = (address: string) => fs.writeFileSync(join(hosted, "expo.json"), JSON.stringify({ ...expo, address }));
  saveHost("probe/old");
  const [observed] = (await reader.read()).expos;
  const noPidCheck = () => { throw new Error("an expo whose host answered must not check the local PID"); };
  assert.equal(observed.hostPhase, "ended", "the inventory worker inspected the host");
  assert.equal(verdict(observed, noPidCheck), "exited", "redraw uses the worker result instead of asking the host again");
  for (const hostPhase of ["unknown-run", "outcome-unknown"] as const) {
    assert.equal(verdict({ ...observed, hostPhase }, () => true), "running", "a host that does not answer proves nothing while its agent runs");
    assert.equal(verdict({ ...observed, hostPhase }, () => false), "exited", "a local expo whose process is gone is not waited for");
  }
  saveHost("probe/new");
  assert.equal(verdict(observed, noPidCheck), "running", "old exit evidence cannot retire a replacement address");
  saveHost("probe/old");
  fs.writeFileSync(join(hosted, "worktree"), "routed");
  assert.equal(verdict(observed, noPidCheck), "running", "routing wins over the worker's exit observation");
  fs.rmSync(tasksHome(), { recursive: true });
  assert.deepEqual(await reader.read(), { workflows: [], expos: [], routedExpos: [] }, "deletions are not cached across refreshes");
  console.log("ok   one inventory enumeration, malformed state, strict failures and real-worker freshness");
} finally {
  reader.stop();
  Object.defineProperty(fs, "readdirSync", { value: original });
  Object.defineProperty(fs, "statSync", { value: originalStat });
  syncBuiltinESMExports();
  fs.rmSync(home, { recursive: true, force: true });
}
