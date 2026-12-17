import assert from "node:assert/strict";
import { mkdtempSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { readStateText } = await import("./state-file.ts");

const home = mkdtempSync(join(tmpdir(), "passe-state-file-"));
const later = () => Date.now() + 10_000;

try {
  const file = join(home, "record.json");
  writeFileSync(file, "first");
  assert.equal(readStateText(file), "first");

  writeFileSync(file, "again");
  assert.equal(readStateText(file), "again", "a same-size write in place is read again while the file is fresh");

  const scratch = `${file}.tmp`;
  writeFileSync(scratch, "third");
  renameSync(scratch, file);
  assert.equal(readStateText(file, later()), "third", "a renamed-in file is read again");

  const old = new Date(Date.now() - 60_000);
  writeFileSync(file, "kept");
  utimesSync(file, old, old);
  assert.equal(readStateText(file), "kept");
  writeFileSync(file, "grown longer");
  assert.equal(readStateText(file), "grown longer", "a write that changes the size is read again");

  rmSync(file);
  assert.throws(() => readStateText(file), { code: "ENOENT" }, "a removed file throws as readFileSync would");
} finally {
  rmSync(home, { recursive: true, force: true });
}
