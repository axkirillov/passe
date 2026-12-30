import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "passe-config-"));
process.env.RELAY_QUEUE_DIR = join(home, "relay", "queue");

const { passConfigFile, passConfigProblems, defaultConfig, loadPassConfig, parsePassConfig } = await import("./passe-config.ts");

assert.equal(passConfigFile(), join(home, "relay", "task", "passe.json"));
assert.deepEqual(loadPassConfig(), { schedule: { everySeconds: 60, timeoutSeconds: 30 }, handoffLimit: 200_000, worktreeBranchPrefix: "feat/", archivedCheckoutDays: 14, taskArtifactDays: 0, theme: "macchiato", cardKeymap: "vim" });
assert.deepEqual(parsePassConfig({}), defaultConfig);
for (const prefix of ["", "topic/", "teams/abc/", "change-"]) assert.equal(parsePassConfig({ worktreeBranchPrefix: prefix }).worktreeBranchPrefix, prefix);
for (const prefix of [false, "../", "-D", "/", "a//b", "foo bar"]) assert.throws(() => parsePassConfig({ worktreeBranchPrefix: prefix }), /worktreeBranchPrefix/);
assert.equal(parsePassConfig({ cardKeymap: "standard" }).cardKeymap, "standard");
assert.equal(parsePassConfig({ cardKeymap: "vim" }).cardKeymap, "vim");
assert.throws(() => parsePassConfig({ cardKeymap: "other" }), /cardKeymap must be/);
assert.deepEqual(parsePassConfig({ harnesses: [] }).harnesses, []);
assert.throws(() => parsePassConfig({ harnesses: ["local", "local"] }), /distinct/);
assert.throws(() => parsePassConfig({ harnesses: ["../path"] }), /distinct/);
assert.deepEqual(parsePassConfig({ schedule: { everySeconds: 300 } }), { ...defaultConfig, schedule: { everySeconds: 300, timeoutSeconds: 30 } });
assert.equal(parsePassConfig({ handoffLimit: 150_000 }).handoffLimit, 150_000);
assert.equal(parsePassConfig({ handoffLimit: 1 }).handoffLimit, 1);
assert.equal(parsePassConfig({ archivedCheckoutDays: 0 }).archivedCheckoutDays, 0);
assert.equal(parsePassConfig({ taskArtifactDays: 30 }).taskArtifactDays, 30);
assert.throws(() => parsePassConfig({ taskArtifactDays: 1.5 }), /taskArtifactDays must be a whole number of days/);
assert.throws(() => parsePassConfig({ archivedCheckoutDays: -1 }), /archivedCheckoutDays must be a whole number of days/);
assert.throws(() => parsePassConfig({ archivedCheckoutDays: "14" }), /archivedCheckoutDays must be a whole number of days/);
assert.deepEqual(parsePassConfig({ mergeMethod: "squash" }), defaultConfig);

mkdirSync(join(home, "relay", "task"), { recursive: true });
writeFileSync(passConfigFile(), JSON.stringify({ schedule: { everySeconds: 120, timeoutSeconds: 10 }, handoffLimit: 180_000 }));
assert.deepEqual(loadPassConfig(), { ...defaultConfig, schedule: { everySeconds: 120, timeoutSeconds: 10 }, handoffLimit: 180_000 });
writeFileSync(passConfigFile(), "{ not json");
assert.throws(() => loadPassConfig(), new RegExp(passConfigFile().replaceAll(".", "\\.")));

for (const [bad, why] of [
  [[], /expected an object/],
  [{ schedule: 60 }, /schedule must be an object/],
  [{ schedule: { everySeconds: 0 } }, /schedule\.everySeconds must be a number of seconds, at least 1/],
  [{ schedule: { timeoutSeconds: "30" } }, /schedule\.timeoutSeconds/],
  [{ handoffLimit: 0 }, /handoffLimit must be a whole number of tokens, at least 1/],
  [{ handoffLimit: -100 }, /handoffLimit must be a whole number of tokens, at least 1/],
  [{ handoffLimit: 1.5 }, /handoffLimit must be a whole number of tokens, at least 1/],
  [{ handoffLimit: "200000" }, /handoffLimit must be a whole number of tokens, at least 1/],
  [{ handoffLimit: null }, /handoffLimit must be a whole number of tokens, at least 1/],
  [{ schedul: {} }, /unknown field schedul/],
  [{ schedule: { every: 60 } }, /unknown field schedule\.every/],
  [{ slack: false }, /unknown field slack/],
] as const) assert.throws(() => parsePassConfig(bad), why);

assert.equal(parsePassConfig({ theme: "latte" }).theme, "latte");
for (const theme of ["", "../x", "a b", 3, null]) assert.throws(() => parsePassConfig({ theme }), /theme must be/);
assert.deepEqual(parsePassConfig({ jira: false }), defaultConfig);
assert.deepEqual(parsePassConfig({ jira: { jql: "query" } }), defaultConfig);
assert.deepEqual(passConfigProblems('{ "schedule": { "everySeconds": 60 }, "handoffLimit": 250000 }'), []);
assert.match(passConfigProblems('{ "schedule": { "everySeconds": -1 } }')[0]!.text, /not valid settings for passe: schedule\.everySeconds/);
assert.match(passConfigProblems('{ "handoffLimit": 0 }')[0]!.text, /not valid settings for passe: handoffLimit/);
assert.match(passConfigProblems("{")[0]!.text, /not valid settings for passe/);
for (const key of ["vm", "machines", "route"]) {
  assert.throws(() => parsePassConfig({ [key]: {} }), /plugins\/machines\/plugin\.json/);
  assert.match(passConfigProblems(JSON.stringify({ [key]: {} }))[0]!.text, /install the machines plugin/);
}
