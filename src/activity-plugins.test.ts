import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { activityRunner } from "./activity-plugins.ts";
import { loadPlugins } from "./plugins.ts";

const home = mkdtempSync(join(tmpdir(), "passe-activity-"));
const dir = join(home, "plugins");
const init = join(home, "init.ts");
const said: string[] = [];
const api = { harnessEnabled: () => true, taskHome: home, settingsProblems: () => [], post: ({ id }: { id: string }) => { said.push(id); } };
const plugin = (name: string, version: string, stops: boolean) => {
  mkdirSync(join(dir, name), { recursive: true });
  writeFileSync(join(dir, name, "index.ts"), `export const activity = {
  onReady(passe) { passe.post({ id: "${name} ${version} ready" }); },
  onAction(id, passe) { passe.post({ id: "${name} ${version} action" }); },
  ${stops ? `onStop(passe) { passe.post({ id: "${name} ${version} stop" }); },` : ""}
};\n//${version}\n`);
};
const heard = () => said.splice(0);

try {
  let kept = 0;
  const runner = activityRunner(api, (_name, hook) => hook(), () => { kept++; });
  const sync = async () => runner.sync(await loadPlugins(dir, undefined, init));
  plugin("clean", "first", true);
  plugin("stuck", "first", false);
  await sync();
  assert.deepEqual(heard(), [], "nothing starts before the Activity view loads");
  runner.ready();
  assert.deepEqual(heard(), ["clean first ready", "stuck first ready"]);
  await sync();
  assert.deepEqual(heard(), [], "loading the same code again starts nothing");

  plugin("clean", "second", true);
  const stale = await loadPlugins(dir, undefined, init);
  plugin("clean", "third one", true);
  await sync();
  assert.deepEqual(heard(), ["clean first stop", "clean third one ready"]);
  runner.sync(stale);
  assert.deepEqual(heard(), [], "a load that finishes late does not bring old code back");
  assert.equal(runner.needsRestart(), false);
  console.log("ok   changed background work stops before its new copy starts");

  plugin("stuck", "second", false);
  await sync();
  await sync();
  assert.deepEqual(heard(), []);
  assert.equal(runner.needsRestart(), true);
  assert.equal(kept, 1);
  runner.hooks().find(one => one.name === "stuck")!.activity.onAction!("x", api);
  assert.deepEqual(heard(), ["stuck first action"], "clicks reach the copy whose work is still running");
  console.log("ok   background work without onStop keeps its old copy and asks for a restart");

  rmSync(join(dir, "clean"), { recursive: true });
  await sync();
  assert.deepEqual(heard(), ["clean third one stop"], "a removed plugin stops");
  assert.deepEqual(runner.hooks().map(one => one.name), ["stuck"]);

  mkdirSync(join(home, "set"));
  writeFileSync(join(home, "set", "index.ts"), `export const configure = ({ word }) => ({ activity: {
  onReady(passe) { passe.post({ id: word + " ready" }); }, onStop(passe) { passe.post({ id: word + " stop" }); } } });`);
  writeFileSync(init, `export default passe => passe.use("./set", { word: "red" });`);
  await sync();
  await sync();
  assert.deepEqual(heard(), ["red ready"], "settings that stay the same keep the running copy");
  writeFileSync(init, `export default passe => passe.use("./set", { word: "green" });`);
  await sync();
  assert.deepEqual(heard(), ["red stop", "green ready"], "new settings from init.ts replace the running copy");
  console.log("ok   removed plugins stop, and new settings count as a change");
} finally {
  rmSync(home, { recursive: true, force: true });
}
