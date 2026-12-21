import assert from "node:assert/strict";

import { changes, edit, keyAt, restored } from "./editing.ts";

const saved = ["phases:", "  - name: build", "    alias: meganerd", "    instruction: Build it.", ""].join("\n");

{
  assert.deepEqual(changes(saved, saved), []);
  console.log("ok   an unchanged file has no changes");
}

{
  const now = saved.replace("meganerd", "megenerd");
  assert.deepEqual(changes(saved, now), [{ from: 2, to: 3, savedFrom: 2, savedTo: 3 }]);
  console.log("ok   a changed line is one change on that line");
}

{
  const now = saved.replace("    alias: meganerd\n", "");
  assert.deepEqual(changes(saved, now), [{ from: 2, to: 2, savedFrom: 2, savedTo: 3 }]);
  console.log("ok   a deleted line is a change with no lines left, before the next line");
}

{
  const now = saved.replace("phases:\n", "keepsHistory: true\nphases:\n").replace("Build it.", "Build it well.");
  assert.deepEqual(changes(saved, now).map((c) => [c.from, c.to]), [[0, 1], [4, 5]]);
  console.log("ok   separate edits are separate changes");
}

{
  const now = saved.replace("phases:\n", "keepsHistory: true\nphases:\n").replace("meganerd", "megenerd");
  const back = restored(saved, now, 3, 3);
  assert.equal(back.count, 1);
  assert.equal(back.text, saved.replace("phases:\n", "keepsHistory: true\nphases:\n"));
  assert.equal(restored(saved, now, 0, 4).text, saved);
  console.log("ok   restoring a line undoes only the changes on it");
}

{
  const now = saved.replace("    alias: meganerd\n", "");
  assert.equal(restored(saved, now, 1, 1).text, saved);
  assert.equal(restored(saved, now, 0, 0).count, 0);
  console.log("ok   a deletion is restored from the line above or below it");
}

{
  assert.equal(edit("abc", "abc"), undefined);
  assert.deepEqual(edit("alias: meganerd", "alias: megenerd"), { from: 10, to: 11, insert: "e" });
  assert.deepEqual(edit("aa", "aaa"), { from: 2, to: 2, insert: "a" });
  console.log("ok   an edit covers only what differs");
}

{
  const lines = ["requires:", "  match: x", "phases:", "  - name: build", "    instruction: >-", "      Build it", "", "      well."];
  assert.equal(keyAt(lines, 0), "requires");
  assert.equal(keyAt(lines, 1), "match");
  assert.equal(keyAt(lines, 3), "name");
  assert.equal(keyAt(lines, 5), "instruction");
  assert.equal(keyAt(lines, 7), "instruction");
  assert.equal(keyAt(lines, 6), "instruction");
  assert.equal(keyAt(['{', '  "theme": "x"', "}"], 1), "theme");
  assert.equal(keyAt(["# nothing"], 0), undefined);
  console.log("ok   the key under the cursor is its own, or the one its text belongs to");
}
