import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { loadExpo } from "./expo-plugins.ts";

const dir = mkdtempSync(join(tmpdir(), "expo-plugins-"));
const plugin = (name: string, body: string) => {
  mkdirSync(join(dir, name), { recursive: true });
  writeFileSync(join(dir, name, "index.ts"), "export {};\n");
  writeFileSync(join(dir, name, "expo.ts"), body);
};
const valid = "export const expoPlugin = { version: 1, id: 'mine', plan: () => ({}) };\n";

try {
  assert.throws(() => loadExpo(join(dir, "missing")), /No Expo plugin is loaded/);
  mkdirSync(join(dir, "jira-inbox"));
  writeFileSync(join(dir, "jira-inbox", "index.ts"), "export {};\n");
  assert.throws(() => loadExpo(dir), /No Expo plugin is loaded/);
  plugin("mine", valid);
  const loaded = loadExpo(dir);
  assert.equal(loaded.plugin.id, "mine", "an installed expo loads");
  assert.equal(loaded.from, "mine");
  plugin("theirs", valid);
  assert.throws(() => loadExpo(dir), /Both mine and theirs provide the expo/);
  rmSync(join(dir, "theirs"), { recursive: true });
  plugin("broken", "export const expoPlugin = { version: 2, id: 'broken', plan: () => ({}) };\n");
  assert.throws(() => loadExpo(dir), /expected a version 1 expo plugin/);
  console.log("ok   an installed expo plugin loads, and two of them are refused");
} finally { rmSync(dir, { recursive: true, force: true }); }
