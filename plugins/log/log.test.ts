import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { defaults, newLogFrom, promptFrom, settingsFrom, settingsOf } from "./log.ts";

const home = mkdtempSync(join(tmpdir(), "passe-log-plugin-"));
try {
  assert.deepEqual(newLogFrom(defaults, { title: "Fix the thing", request: "Fix the thing.\n\nSoon." }), {
    "SUMMARY.md": "# Fix the thing\n\n- [What prompted this](prompted.md)\n- [The goal](goal.md)\n- [Where it stands](where-it-stands.md)\n",
    "prompted.md": "# What prompted this\n\nFix the thing.\n\nSoon.\n",
    "goal.md": "# The goal\n",
    "where-it-stands.md": "# Where it stands\n",
  });
  assert.equal(newLogFrom(defaults, { title: "Untitled" })["prompted.md"], "# What prompted this\n");

  const flat = settingsOf({ summary: "", pages: [{ title: "Notes", file: "notes.md", text: "{title}" }] });
  assert.deepEqual(newLogFrom(flat, { title: "Fix it" }), { "notes.md": "# Notes\n\nFix it\n" });
  assert.deepEqual(newLogFrom(settingsOf({ summary: "", pages: [] }), { title: "Nothing" }), {});

  assert.equal(promptFrom(defaults, { dir: "/log", artifacts: "/artifacts" }),
    "Your log is /log. Read it and keep it current. Files you make that the log points to, or that a later session needs, go in /artifacts.");
  assert.equal(promptFrom(settingsOf({ prompt: [] }), { dir: "/log", artifacts: "/artifacts" }), "");

  assert.throws(() => settingsOf({ pages: [{ title: "A", file: "../a.md" }] }), /no folder/);
  assert.throws(() => settingsOf({ pages: [{ title: "A", file: "a.txt" }] }), /ending in \.md/);
  assert.throws(() => settingsOf({ pages: [{ file: "a.md" }] }), /needs a title/);
  assert.throws(() => settingsOf({ pages: [{ title: "A", file: "a.md", extra: 1 }] }), /does not take extra/);
  assert.throws(() => settingsOf({ prompt: "one" }), /prompt must be a list/);
  assert.throws(() => settingsOf({ other: 1 }), /unknown log setting other/);

  const file = join(home, "plugin.json");
  assert.deepEqual(settingsFrom(file), defaults);
  writeFileSync(file, JSON.stringify({ beforeLeaving: "Update the notes." }));
  assert.equal(settingsFrom(file).beforeLeaving, "Update the notes.");
  writeFileSync(file, "[]");
  assert.throws(() => settingsFrom(file), /must be an object/);
} finally {
  rmSync(home, { recursive: true, force: true });
}
console.log("log plugin: new logs, prompts and settings passed");
