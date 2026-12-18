import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { loadExpo } from "./expo-plugins.ts";
import type { ExpoPlugin } from "./plugin-api.ts";

const dir = mkdtempSync(join(tmpdir(), "expo-plugins-"));
const bundled: ExpoPlugin = { version: 1, id: "expo", plan: () => { throw new Error("unused"); } };
const plugin = (name: string, body: string) => {
  mkdirSync(join(dir, name), { recursive: true });
  writeFileSync(join(dir, name, "index.ts"), "export {};\n");
  writeFileSync(join(dir, name, "expo.ts"), body);
};
const valid = "export const expoPlugin = { version: 1, id: 'mine', plan: () => ({}) };\n";

try {
  assert.equal(loadExpo(join(dir, "missing"), bundled).plugin, bundled, "without plugins passe uses its own expo");
  mkdirSync(join(dir, "jira-inbox"));
  writeFileSync(join(dir, "jira-inbox", "index.ts"), "export {};\n");
  assert.equal(loadExpo(dir, bundled).plugin, bundled, "a plugin without expo.ts leaves the default in place");
  plugin("mine", valid);
  const loaded = loadExpo(dir, bundled);
  assert.equal(loaded.plugin.id, "mine", "an installed expo replaces the default");
  assert.equal(loaded.from, "mine");
  plugin("theirs", valid);
  assert.throws(() => loadExpo(dir, bundled), /Both mine and theirs provide the expo/);
  rmSync(join(dir, "theirs"), { recursive: true });
  plugin("broken", "export const expoPlugin = { version: 2, id: 'broken', plan: () => ({}) };\n");
  assert.throws(() => loadExpo(dir, bundled), /expected a version 1 expo plugin/);
  console.log("ok   an installed expo plugin replaces the default, and two of them are refused");
} finally { rmSync(dir, { recursive: true, force: true }); }
