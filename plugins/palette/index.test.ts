import assert from "node:assert/strict";

import type { CommandApi } from "../../src/commands.ts";
import { bundledPalette } from "../../src/plugins.ts";
import { commands, palette } from "./index.ts";
import settings from "./plugin.json" with { type: "json" };

{
  let opened = 0;
  const passe = { openPalette: () => opened++ } as unknown as CommandApi;
  assert.deepEqual(commands.map((c) => c.id), ["palette"]);
  commands[0]!.run(passe);
  assert.equal(opened, 1);
  console.log("ok   the palette registers one command, which opens it");
}

{
  assert.deepEqual(bundledPalette.commandKeys, { palette: ["Cmd+P"] });
  assert.deepEqual(settings.letters, { tasks: "t", artifacts: "a", worktrees: "w" });
  console.log("ok   passe ships the palette with ⌘P and its letters in plugin.json");
}

{
  const all = [
    { id: "palette", name: "Command Palette…", says: "" },
    { id: "tasks", name: "Tasks", says: "" },
    { id: "themes", name: "Themes…", says: "" },
  ];
  assert.deepEqual(palette.rows(all, settings), [{ id: "tasks", letter: "t" }, { id: "themes" }]);
  assert.deepEqual(palette.rows(all, { letters: { themes: "h", tasks: 3 } }), [{ id: "tasks" }, { id: "themes", letter: "h" }]);
  assert.deepEqual(palette.rows(all, undefined), [{ id: "tasks" }, { id: "themes" }]);
  console.log("ok   the palette keeps the registry's order, leaves itself out and takes letters only from its settings");
}
