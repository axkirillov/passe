import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ActivityUpdate } from "./activity.ts";
import { pluginFiles, stampOf, pluginsChangedCardId, pluginsChangedNote, showUpdateCards, type UpdateCards } from "./plugin-code-watch.ts";

const pluginCodeStamp = (folder: string) => stampOf(pluginFiles([folder]).code);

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

  const at = new Date(Date.now() - 60_000);
  utimesSync(join(dir, "provider", "index.ts"), at, at);
  assert.notEqual(pluginCodeStamp(dir), changed, "a reinstalled file with a new time counts as changed");
  rmSync(join(dir, "provider"), { recursive: true });
  assert.equal(pluginCodeStamp(dir), "", "a removed plugin leaves no code");
  assert.equal(pluginCodeStamp(join(dir, "missing")), "", "a missing plugins folder has no code");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log("ok   plugin code counts as changed only when a loaded module changes");

const build: ActivityUpdate = { id: "build-b", state: "offer", title: "A new passe build has 1 new commit", detail: "Newer change", action: "Install" };
const none: UpdateCards = { restart: false };
const quiet = { pluginsChanged: false, installing: false };

const restartOnly = showUpdateCards(none, { ...quiet, pluginsChanged: true });
assert.deepEqual(restartOnly.posts.map(p => [p.id, p.action]), [[pluginsChangedCardId, "Restart"]]);
assert.deepEqual(showUpdateCards(restartOnly.shown, { ...quiet, pluginsChanged: true }).posts, [], "a shown restart card is not posted again");
assert.deepEqual(showUpdateCards(restartOnly.shown, quiet).posts, [{ id: pluginsChangedCardId, state: "offer", title: "", gone: true }], "code put back withdraws the card");
console.log("ok   changed plugin code alone offers a restart");

const installOnly = showUpdateCards(none, { ...quiet, build });
assert.deepEqual(installOnly.posts, [build], "a build alone keeps its own card");

const merged = showUpdateCards(restartOnly.shown, { ...quiet, build, pluginsChanged: true });
assert.deepEqual(merged.posts.map(p => [p.id, p.gone ?? false]), [[pluginsChangedCardId, true], ["build-b", false]], "a build arriving withdraws the restart card");
const card = merged.posts[1];
assert.equal(card.action, "Install and restart");
assert.equal(card.detail, `Newer change\n${pluginsChangedNote}`);
assert.equal(merged.shown.restart, false);
assert.deepEqual(showUpdateCards(merged.shown, { ...quiet, build, pluginsChanged: true }).posts, [], "the merged card is not posted again");

const lateChange = showUpdateCards(installOnly.shown, { ...quiet, build, pluginsChanged: true });
assert.deepEqual(lateChange.posts.map(p => [p.id, p.action]), [["build-b", "Install and restart"]], "plugins changing under a shown build fold into its card");
console.log("ok   a build offer and a plugin restart share one card");

const installing = showUpdateCards(merged.shown, { pluginsChanged: true, installing: true });
assert.deepEqual(installing.posts, [{ id: "build-b", state: "offer", title: "", gone: true }], "an install already restarts passe, so no restart card follows it");
assert.deepEqual(installing.shown, { restart: false });

const withdrawn = showUpdateCards(merged.shown, { ...quiet, pluginsChanged: true });
assert.deepEqual(withdrawn.posts.map(p => [p.id, p.gone ?? false]), [["build-b", true], [pluginsChangedCardId, false]], "a withdrawn build leaves the restart card behind");
console.log("ok   the restart card returns when the build offer goes without an install");
