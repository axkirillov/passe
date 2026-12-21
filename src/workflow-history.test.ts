import "./fixture-session-home.ts";
import "./fixture-workflow-host.ts";
import "./fixture-catalog.ts";
import assert from "node:assert/strict";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { blank, list, rename, revision, revisions, save, snapshot } from "../plugins/workflows/workflow.ts";

const dir = fs.mkdtempSync(join(tmpdir(), "passe-workflow-history-"));
const file = join(dir, "publish.yml");
const original = blank();
const edited = original.replace("name: work", "name: publish");
const bodies = (name: string) => Promise.all(revisions(name, dir).map(at => revision(name, at, dir)));

try {
  assert.deepEqual(revisions("new", dir), []);
  assert.deepEqual(fs.readdirSync(dir), []);
  assert.equal(save("new", original, dir).ok, true);
  assert.deepEqual(await bodies("new"), [original]);
  fs.writeFileSync(file, original);
  const running = snapshot("publish", dir);
  assert.equal(save("publish", "phases: []", dir).ok, false);
  assert.deepEqual(await bodies("publish"), []);
  assert.equal(save("publish", edited.trimEnd(), dir).ok, true);
  assert.equal(fs.readFileSync(file, "utf8"), edited);
  assert.equal(running.text, original);
  const times = revisions("publish", dir);
  assert.ok(times[0] > times[1]);
  assert.deepEqual(await bodies("publish"), [edited, original]);
  assert.deepEqual(list(dir).map(entry => entry.name), ["new", "publish"]);
  assert.equal(save("publish", edited, dir).ok, true);
  assert.equal(save("publish", "bad: yaml", dir).ok, false);
  assert.deepEqual(revisions("publish", dir), times);
  assert.equal(save("publish", await revision("publish", times[1], dir), dir).ok, true);
  assert.deepEqual(await bodies("publish"), [original, edited, original]);

  const external = "phases: [";
  fs.writeFileSync(file, external);
  assert.equal(save("publish", edited, dir).ok, true);
  const history = [edited, external, original, edited, original];
  assert.deepEqual(await bodies("publish"), history);
  assert.equal(rename("publish", "ship", dir).ok, true);
  assert.deepEqual(await bodies("publish"), []);
  assert.equal(rename("ship", "Ship", dir).ok, true);
  assert.deepEqual(await bodies("Ship"), history);
  assert.equal(snapshot("Ship", dir).file, join(dir, "Ship.yml"));
  fs.unlinkSync(join(dir, "new.yaml"));
  assert.equal(rename("Ship", "new", dir).ok, false);
  assert.deepEqual(await bodies("new"), [original]);
  assert.deepEqual(await bodies("Ship"), history);
  assert.throws(() => revisions("../escape", dir));
  await assert.rejects(revision("../escape", times[0], dir));
  await assert.rejects(revision("Ship", "../other", dir));

  const renameFile = fs.renameSync;
  try {
    fs.renameSync = (from, to) => {
      if (String(to).endsWith(".yml")) throw new Error("Workflow is read-only");
      renameFile(from, to);
    };
    syncBuiltinESMExports();
    assert.equal(save("Ship", original, dir).ok, false);
    assert.equal(rename("Ship", "other", dir).ok, false);
  } finally {
    fs.renameSync = renameFile;
    syncBuiltinESMExports();
  }
  assert.deepEqual(await bodies("Ship"), history);
  assert.deepEqual(await bodies("other"), []);
  assert.equal(snapshot("Ship", dir).text, edited);
  fs.writeFileSync(join(dir, ".history", "blocked"), "not a directory");
  assert.equal(save("blocked", original, dir).ok, false);
  assert.equal(fs.existsSync(join(dir, "blocked.yaml")), false);
  console.log("ok   workflow revisions preserve the original, external edits and restores, and follow successful renames and saves only");
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
