import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pluginCodeStamp, pluginsChangedCardId, watchPluginCode } from "./plugin-code-watch.ts";

const dir = mkdtempSync(join(tmpdir(), "passe-plugin-code-"));
try {
  mkdirSync(join(dir, "provider", "node_modules", "dep"), { recursive: true });
  mkdirSync(join(dir, "provider", "skills"), { recursive: true });
  writeFileSync(join(dir, "provider", "index.ts"), "export {};\n");
  writeFileSync(join(dir, "provider", "session-provider.ts"), "export const keys = [\"a\"];\n");
  writeFileSync(join(dir, "provider", "plugin.json"), "{}\n");
  writeFileSync(join(dir, "provider", "skills", "SKILL.md"), "# skill\n");
  writeFileSync(join(dir, "provider", "node_modules", "dep", "index.js"), "\n");
  const loaded = pluginCodeStamp(dir);

  writeFileSync(join(dir, "provider", "plugin.json"), "{\"codexHome\": {}}\n");
  writeFileSync(join(dir, "provider", "skills", "SKILL.md"), "# changed skill\n");
  writeFileSync(join(dir, "provider", "node_modules", "dep", "index.js"), "changed\n");
  mkdirSync(join(dir, ".install-stage"));
  writeFileSync(join(dir, ".install-stage", "index.ts"), "export {};\n");
  assert.equal(pluginCodeStamp(dir), loaded, "settings, skills, dependencies and hidden folders are read fresh or not code passe loaded");

  writeFileSync(join(dir, "provider", "session-provider.ts"), "export const keys = [\"a\", \"codexHome\"];\n");
  const changed = pluginCodeStamp(dir);
  assert.notEqual(changed, loaded, "a changed helper module is new plugin code");

  const first = watchPluginCode(loaded, changed, false);
  assert.equal(first.posted, true);
  assert.equal(first.update?.id, pluginsChangedCardId);
  assert.equal(first.update?.state, "offer");
  assert.equal(first.update?.action, "Restart");
  assert.deepEqual(watchPluginCode(loaded, changed, true), { posted: true }, "a posted card is not posted again");
  assert.deepEqual(watchPluginCode(loaded, loaded, false), { posted: false }, "unchanged code posts nothing");
  const back = watchPluginCode(loaded, loaded, true);
  assert.equal(back.posted, false);
  assert.equal(back.update?.gone, true, "code put back as it was loaded withdraws the card");

  const at = new Date(Date.now() - 60_000);
  utimesSync(join(dir, "provider", "index.ts"), at, at);
  assert.notEqual(pluginCodeStamp(dir), changed, "a reinstalled file with a new time counts as changed");
  rmSync(join(dir, "provider"), { recursive: true });
  assert.equal(pluginCodeStamp(dir), "", "a removed plugin leaves no code");
  assert.equal(pluginCodeStamp(join(dir, "missing")), "", "a missing plugins folder has no code");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log("ok   passe offers a restart when plugin code changes after it was loaded");
