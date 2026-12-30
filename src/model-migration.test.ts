import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { migrateModels } from "./model-migration.ts";

const root = mkdtempSync(join(tmpdir(), "passe-model-migration-"));
const plugins = join(root, "plugins");
const file = join(root, "models.json");
const read = (path: string) => JSON.parse(readFileSync(path, "utf8"));
const owners = [
  { id: "claude", plugin: "claude", file: join(plugins, "claude", "plugin.json"), defaults: { models: [] } },
  { id: "codex", plugin: "provider", file: join(plugins, "provider", "plugin.json"), defaults: {} },
];
const old = {
  models: [
    { id: "opus", label: "Opus 5.5", agent: "claude", spec: "claude-opus-5-5", efforts: ["medium", "high"] },
    { id: "sol", label: "6.2 Sol", agent: "codex", spec: "openai-codex/gpt-6.2-sol", efforts: ["xhigh"] },
    { id: "neon", label: "Neon", agent: "pi", spec: "google/gemini-4-neon", efforts: ["high"] },
  ],
  defaults: { claude: "opus", codex: "sol", task: "workhorse", fixer: "workhorse" },
  aliases: { workhorse: { model: "opus", effort: "medium" } },
  expo: { agent: "claude", spec: "claude-opus-5-5", effort: "medium" },
};

try {
  assert.deepEqual(migrateModels(file, plugins, owners), [], "without models.json nothing moves");

  mkdirSync(join(plugins, "provider"), { recursive: true });
  writeFileSync(join(plugins, "provider", "plugin.json"), JSON.stringify({ openai: "codex", drivers: {} }));
  mkdirSync(join(plugins, "expo"), { recursive: true });
  writeFileSync(join(plugins, "expo", "plugin.json"), JSON.stringify({ prompt: "prompt.md" }));
  writeFileSync(file, JSON.stringify(old));
  const notes = migrateModels(file, plugins, owners);

  assert.deepEqual(read(join(plugins, "claude", "plugin.json")), { models: [{ id: "opus", label: "Opus 5.5", spec: "claude-opus-5-5", efforts: ["medium", "high"] }], default: "opus" });
  assert.deepEqual(read(join(plugins, "provider", "plugin.json")), { openai: "codex", drivers: {}, models: [{ id: "sol", label: "6.2 Sol", spec: "openai-codex/gpt-6.2-sol", efforts: ["xhigh"] }], default: "sol" }, "an installed harness keeps its own settings and gains its models");
  assert.deepEqual(read(join(plugins, "pi", "plugin.json")), { models: [{ id: "neon", label: "Neon", spec: "google/gemini-4-neon", efforts: ["high"] }] });
  assert.deepEqual(read(join(plugins, "composer", "plugin.json")), { task: "workhorse" });
  assert.deepEqual(read(join(plugins, "expo", "plugin.json")), { prompt: "prompt.md", agent: "claude", spec: "claude-opus-5-5", effort: "medium" });
  assert.equal(existsSync(file), false, "nothing stays in models.json, not even the aliases");
  assert.deepEqual(read(`${file}.migrated`), old, "the old file is kept");
  assert.ok(notes.some((note) => note.includes("No pi harness is installed")));
  console.log("ok   models.json moves into the harness, composer and expo settings once, keeping the old file");

  writeFileSync(file, JSON.stringify({ aliases: old.aliases }));
  assert.deepEqual(migrateModels(file, plugins, owners), [], "a models.json with only aliases is left alone");

  writeFileSync(file, JSON.stringify({ models: [{ ...old.models[0], label: "Other" }], defaults: {} }));
  const again = migrateModels(file, plugins, owners);
  assert.equal(read(join(plugins, "claude", "plugin.json")).models[0].label, "Opus 5.5", "settings that already have models are not overwritten");
  assert.ok(again.some((note) => note.includes("already has models")));
  assert.ok(existsSync(`${file}.migrated-2`), "a second backup does not overwrite the first");
  assert.equal(existsSync(file), false, "nothing is left in models.json");
  console.log("ok   a second migration keeps existing settings and backups");
} finally {
  rmSync(root, { recursive: true, force: true });
}
