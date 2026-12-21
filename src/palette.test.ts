import assert from "node:assert/strict";

import { registryOf } from "./commands.ts";
import { coreCommands, describedOnly } from "./core-commands.ts";
import { commandOfLetter, paletteOf, paletteRows, plainPalette, type PluginPalette } from "./palette.ts";
import { bundledPalette, commandSourcesIn, paletteProvider } from "./plugins.ts";

const none = { plugins: [], problems: [] };
const { commands } = registryOf(coreCommands(describedOnly), commandSourcesIn(none), () => { throw new Error("unused"); });
const shown = paletteRows(commands, paletteProvider(none));

{
  assert.deepEqual(shown.problems, []);
  assert.equal(shown.rows.some((r) => r.id === "palette"), false, "the palette does not list itself");
  assert.deepEqual(shown.rows.map((r) => r.id), commands.filter((c) => c.id !== "palette").map((c) => c.id));
  assert.deepEqual(shown.rows.filter((r) => r.letter).map((r) => [r.id, r.letter]), [["tasks", "t"], ["artifacts", "a"], ["worktrees", "w"]]);
  console.log("ok   the default palette lists every registered command, with t, a and w for tasks, artifacts and worktrees");
}

{
  assert.equal(commandOfLetter("t", shown.rows)?.id, "tasks");
  assert.equal(commandOfLetter("A", shown.rows)?.id, "artifacts");
  assert.equal(commandOfLetter("w", shown.rows)?.id, "worktrees");
  assert.equal(commandOfLetter("z", shown.rows), undefined);
  console.log("ok   a letter, shifted or not, runs its row, and a letter no row has runs nothing");
}

{
  const said = plainPalette(shown.rows);
  assert.match(said, new RegExp(`${shown.rows.length} commands`));
  assert.match(said, /^  t  Tasks/m);
  assert.match(said, /^     New Task/m);
  for (const r of shown.rows) assert.ok(said.includes(r.says), r.says);
  console.log("ok   the text read names every row, its letter and what it does");
}

{
  const provider = (rows: PluginPalette["rows"]) => ({ name: "mine", palette: { rows }, settings: undefined });
  const odd = paletteRows(commands, provider(() => [{ id: "ghost" }, { id: "tasks", letter: "x" }, { id: "inbox", letter: "x" }, { id: "themes", letter: "XY" }, { id: "tasks" }]));
  assert.deepEqual(odd.rows.map((r) => [r.id, r.letter ?? ""]), [["tasks", "x"], ["inbox", ""], ["themes", ""]]);
  assert.deepEqual(odd.problems, [
    "plugin mine: the palette lists ghost, which no one registers.",
    "plugin mine: Inbox and Tasks both use x in the palette; only Tasks has it.",
    "plugin mine: the palette letter for themes must be one lowercase letter or digit.",
  ]);
  const thrown = paletteRows(commands, provider(() => { throw new Error("boom"); }));
  assert.equal(thrown.rows.length, commands.length);
  assert.deepEqual(thrown.problems, ["plugin mine: palette rows failed: boom"]);
  console.log("ok   a replacement palette's unknown IDs, clashing letters and failures are said, and the list still shows");
}

{
  assert.equal(paletteOf({}), "palette needs a rows function.");
  assert.equal(paletteOf(bundledPalette.palette), bundledPalette.palette);
  console.log("ok   a palette export needs a rows function");
}
