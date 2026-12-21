import "./fixture-workflow-host.ts";
import "./fixture-catalog.ts";
import assert from "node:assert/strict";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = fs.mkdtempSync(join(tmpdir(), "passe-workflow-read-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { roundDir, workflowsDir } = await import("./paths.ts");
const { plantWorkflows } = await import("./fixture-workflows.ts");
fs.mkdirSync(workflowsDir(), { recursive: true });
plantWorkflows(workflowsDir());
const W = await import("../plugins/workflows/workflow-run.ts");
const { snapshot } = await import("../plugins/workflows/workflow.ts");
const round = roundDir("fixture");
fs.mkdirSync(round, { recursive: true });
const created = W.create(round, join(home, "log"), snapshot("feature"));
const state = join(round, "workflow-state.json");
const definition = fs.readFileSync(join(round, "workflow.yaml"), "utf8");
const originals = new Map(["readFileSync", "realpathSync", "existsSync"].map(name => [name, fs[name as keyof typeof fs]]));
try {
  assert.deepEqual(await W.readAsync(round), W.read(round));
  const alias = join(home, "alias", "fixture", "round");
  fs.mkdirSync(join(home, "alias", "fixture"), { recursive: true });
  fs.symlinkSync(round, alias);
  for (const name of originals.keys()) Object.defineProperty(fs, name, { value: () => { throw new Error(`unexpected synchronous ${name}`); } });
  syncBuiltinESMExports();
  assert.deepEqual(await W.readAsync(round), created);
  assert.deepEqual(await W.readAsync(alias), created, "canonical-path checks also use async I/O");
  for (const [name, original] of originals) Object.defineProperty(fs, name, { value: original });
  syncBuiltinESMExports();
  for (const value of [null, {}, { ...created, id: "other" }, { ...created, round: home }, { ...created, version: 2 }, { ...created, index: 100 }, { ...created, status: "unknown" }]) {
    fs.writeFileSync(state, JSON.stringify(value));
    assert.throws(() => W.read(round));
    await assert.rejects(W.readAsync(round));
  }
  fs.writeFileSync(state, "invalid json");
  await assert.rejects(W.readAsync(round));
  W.persist(created);
  fs.writeFileSync(join(round, "workflow.yaml"), definition.replace("Investigate", "Read"));
  await assert.rejects(W.readAsync(round), /snapshot and state disagree/);
  fs.rmSync(join(round, "workflow.yaml"));
  await assert.rejects(W.readAsync(round), /ENOENT/);
  fs.writeFileSync(join(round, "workflow.yaml"), definition);
  fs.rmSync(state);
  assert.equal(await W.readAsync(round), undefined);
  W.persist({ ...created, status: "completed" });
  assert.equal((await W.readAsync(round))?.status, "completed", "each read observes the new state");
  fs.rmSync(round, { recursive: true });
  assert.equal(await W.readAsync(round), undefined);
  console.log("ok   fresh async workflow state/definition reads preserve validation without synchronous filesystem calls");
} finally {
  for (const [name, original] of originals) Object.defineProperty(fs, name, { value: original });
  syncBuiltinESMExports();
  fs.rmSync(home, { recursive: true, force: true });
}
