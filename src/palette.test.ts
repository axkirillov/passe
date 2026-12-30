import assert from "node:assert/strict";

import { registryOf } from "./commands.ts";
import { coreCommands, describedOnly } from "./core-commands.ts";
import { commandOfLetter, paletteOf, paletteRows, plainPalette, searchPalette, type PaletteTyping, type PluginPalette } from "./palette.ts";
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
  const rows = [
    { id: "new-task", name: "New Task", says: "write a request and start a task" },
    { id: "tasks", name: "Tasks", says: "requests and logs together", letter: "t" },
    { id: "themes", name: "Themes…", says: "pick the window's colours", letter: "x" },
    { id: "usage", name: "Token Usage…", says: "tokens and cost by task and model" },
    { id: "settings", name: "Settings…", says: "passe's own settings" },
  ];
  const found = (query: string) => searchPalette(rows, query).map((r) => r.id);
  assert.deepEqual(found(""), rows.map((r) => r.id));
  assert.deepEqual(found("  "), rows.map((r) => r.id));
  assert.deepEqual(found("t"), ["tasks", "themes", "usage", "new-task", "settings"]);
  assert.deepEqual(found("X"), ["themes"], "a letter finds its row even when no word holds it");
  assert.deepEqual(found("task"), ["tasks", "new-task", "usage"]);
  assert.deepEqual(found("task new"), ["new-task"]);
  assert.deepEqual(found("COST"), ["usage"]);
  assert.deepEqual(found("token colours"), []);
  console.log("ok   a search puts the row with that letter first, then names, then descriptions, and needs every word");
}

{
  const typing = (say?: () => unknown) => paletteRows(commands, { name: "mine", palette: { rows: () => [{ id: "tasks" }], ...(say && { typing: say as () => PaletteTyping }) }, settings: undefined });
  assert.equal(shown.typing, "search");
  assert.deepEqual([typing().typing, typing().problems], ["search", []]);
  assert.deepEqual([typing(() => "letters").typing, typing(() => "letters").problems], ["letters", []]);
  assert.deepEqual([typing(() => "loud").typing, typing(() => "loud").problems], ["search", [`plugin mine: palette typing must be "search" or "letters".`]]);
  const thrown = typing(() => { throw new Error("boom"); });
  assert.deepEqual([thrown.typing, thrown.rows.length, thrown.problems], ["search", 1, ["plugin mine: palette typing failed: boom"]]);
  console.log("ok   typing searches unless the plugin gives the keys to its letters, and a bad answer is said");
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
  assert.equal(paletteOf({ rows: () => [], typing: "letters" }), "palette typing must be a function.");
  assert.equal(paletteOf(bundledPalette.palette), bundledPalette.palette);
  console.log("ok   a palette export needs a rows function");
}
