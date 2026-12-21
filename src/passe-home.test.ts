import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { passeHome } from "./passe-home.ts";

const root = mkdtempSync(join(tmpdir(), "passe-home-"));
try {
  const fresh = join(root, "fresh");
  mkdirSync(join(fresh, ".task"), { recursive: true });
  assert.equal(passeHome(fresh), join(fresh, ".passe"));
  assert.equal(existsSync(join(fresh, ".passe")), false, "an unrelated .task stays separate");

  const old = join(root, "existing");
  const tasks = join(old, ".task", "tasks");
  mkdirSync(tasks, { recursive: true });
  writeFileSync(join(tasks, "request.md"), "existing");
  const home = passeHome(old);
  assert.equal(home, join(old, ".passe"));
  assert.equal(readFileSync(join(home, "tasks", "request.md"), "utf8"), "existing");
  writeFileSync(join(home, "init.ts"), "new");
  assert.equal(readFileSync(join(old, ".task", "init.ts"), "utf8"), "new");
  assert.equal(realpathSync(home), realpathSync(join(old, ".task")));

  const both = join(root, "both");
  mkdirSync(join(both, ".task", "rounds"), { recursive: true });
  mkdirSync(join(both, ".passe"));
  assert.equal(realpathSync(passeHome(both)), realpathSync(join(both, ".passe")));
  assert.notEqual(realpathSync(passeHome(both)), realpathSync(join(both, ".task")));

  const broken = join(root, "broken");
  mkdirSync(broken);
  symlinkSync("absent", join(broken, ".passe"));
  assert.throws(() => passeHome(broken), /must point to a directory/);
} finally {
  rmSync(root, { force: true, recursive: true });
}
