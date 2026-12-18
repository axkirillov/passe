import assert from "node:assert/strict";

import type { Chord } from "./chord.ts";
import { commandKeysOf, commandOfChord, letterOfChord, pluginCommandsOf, registryOf, type CommandApi, type CommandSource } from "./commands.ts";
import { coreCommands, describedOnly } from "./core-commands.ts";

const api = (): CommandApi => ({ taskHome: "/home", startTask: async () => ({}), post: () => {}, openPalette: () => {} });
const core = coreCommands(describedOnly, [{ id: "pi", label: "Update Pi", run: () => {} }]);

{
  const { commands, problems } = registryOf(core, [], api);
  assert.deepEqual(problems, []);
  assert.deepEqual(commands.map(c => c.id), [
    "new-task", "inbox", "tasks", "artifacts", "worktrees", "workflows", "themes", "models", "prices", "settings", "usage",
    "update-pi", "restart-tmux", "install-update",
  ]);
  assert.deepEqual(commands.filter(c => c.key).map(c => [c.id, c.key]), [["new-task", "n"], ["inbox", "i"]]);
  console.log("ok   passe registers its own commands, with ⌘N and ⌘I, and harness updates before the upkeep ones");
}

{
  const ran: string[] = [];
  const sources: CommandSource[] = [
    { name: "palette", commands: [{ id: "palette", name: "Command Palette…", run: (passe) => { passe.openPalette(); } }], keys: { palette: "p" } },
    { name: "notes", commands: [{ id: "standup", name: "Standup", says: "today's notes", run: () => { ran.push("standup"); return { ok: true, note: "opened" }; } }], keys: { standup: "j" } },
  ];
  const { commands, problems } = registryOf(core, sources, () => ({ ...api(), openPalette: () => ran.push("palette") }));
  assert.deepEqual(problems, []);
  assert.deepEqual(commands.filter(c => c.group === "plugins").map(c => [c.id, c.from, c.key]), [["palette", "palette", "p"], ["standup", "notes", "j"]]);
  assert.equal(commands.findIndex(c => c.id === "palette"), commands.findIndex(c => c.id === "update-pi") - 2, "plugin commands sit between passe's and the upkeep ones");
  const standup = commands.find(c => c.id === "standup")!;
  assert.equal(standup.says, "today's notes");
  assert.deepEqual(standup.run(), { ok: true, note: "opened" });
  commands.find(c => c.id === "palette")!.run();
  assert.deepEqual(ran, ["standup", "palette"]);
  console.log("ok   plugin commands join the registry with their keys from plugin.json and run with the passe API");
}

{
  const sources: CommandSource[] = [
    { name: "a", commands: [{ id: "tasks", name: "My tasks", run: () => {} }, { id: "one", name: "One", run: () => {} }], keys: { one: "n", ghost: "g" } },
    { name: "b", commands: [{ id: "one", name: "Other one", run: () => {} }, { id: "two", name: "Two", run: () => {} }, { id: "three", name: "Three", run: () => {} }], keys: { two: "q", three: "k" } },
    { name: "c", commands: [{ id: "four", name: "Four", run: () => {} }], keys: { four: "k" } },
  ];
  const { commands, problems } = registryOf(core, sources, api);
  assert.deepEqual(problems, [
    "plugin a: plugin.json gives a key to ghost, which the plugin does not register.",
    "plugin a: command tasks is already registered by passe.",
    "plugin a: One cannot have ⌘N, which New Task uses.",
    "plugin b: command one is already registered by plugin a.",
    "plugin b: Two cannot have ⌘Q, which the system menus uses.",
    "plugin c: Four cannot have ⌘K, which Three uses.",
  ]);
  assert.equal(commands.find(c => c.id === "tasks")!.from, "passe");
  assert.deepEqual(commands.filter(c => c.group === "plugins").map(c => [c.id, c.from, c.key ?? ""]), [["one", "a", ""], ["two", "b", ""], ["three", "b", "k"], ["four", "c", ""]]);
  console.log("ok   a taken ID drops the later command, and a taken or system key leaves it without a key, each said once");
}

{
  assert.equal(pluginCommandsOf(undefined), undefined);
  assert.equal(pluginCommandsOf({}), "commands must be an array.");
  assert.equal(pluginCommandsOf([{ id: "Bad", name: "x", run: () => {} }]), "a command id must be lowercase letters, digits, and hyphens, starting with a letter.");
  assert.equal(pluginCommandsOf([{ id: "a", name: " ", run: () => {} }]), "command a needs a name.");
  assert.equal(pluginCommandsOf([{ id: "a", name: "A" }]), "command a needs a run function.");
  assert.equal(pluginCommandsOf([{ id: "a", name: "A", run: () => {} }, { id: "a", name: "B", run: () => {} }]), "command a is listed twice.");
  assert.equal(commandKeysOf({ a: "AB" }), "commands.a in plugin.json must be one lowercase letter or digit.");
  assert.deepEqual(commandKeysOf({ a: "x", b: "4" }), { a: "x", b: "4" });
  console.log("ok   malformed commands and command keys are refused with a reason");
}

const press = (key: string, more: Partial<Chord> = {}): Chord => ({ type: "keyDown", key, ...more });
const letters: [string, Chord, boolean, string | undefined][] = [
  ["⌘P is p", press("p", { meta: true }), true, "p"],
  ["the case is folded", press("P", { meta: true }), true, "p"],
  ["⌘⇧P is not p", press("P", { meta: true, shift: true }), true, undefined],
  ["⌃⌘P is not p", press("p", { meta: true, control: true }), true, undefined],
  ["⌥ is never ours", press("p", { meta: true, alt: true }), true, undefined],
  ["a letter alone is the field's", press("p"), true, undefined],
  ["letting go is not a press", press("p", { type: "keyUp", meta: true }), true, undefined],
  ["esc is not a letter", press("Escape", { meta: true }), true, undefined],
  ["the code wins over a layout's key", press("π", { meta: true, code: "KeyP" }), true, "p"],
  ["digits count", press("4", { meta: true, code: "Digit4" }), true, "4"],
  ["off a Mac the chord is ⌃⇧P", press("P", { control: true, shift: true }), false, "p"],
  ["⌘P off a Mac is nobody's", press("p", { meta: true }), false, undefined],
  ["⌃P alone is the terminal's", press("p", { control: true }), false, undefined],
];
for (const [name, chord, mac, want] of letters) assert.equal(letterOfChord(chord, mac), want, name);
console.log("ok   a chord is one letter or digit with ⌘ on a Mac and ⌃⇧ elsewhere, and nothing else");

{
  const { commands } = registryOf(core, [{ name: "palette", commands: [{ id: "palette", name: "Command Palette…", run: () => {} }], keys: { palette: "p" } }], api);
  assert.equal(commandOfChord(commands, press("n", { meta: true }), true)?.id, "new-task");
  assert.equal(commandOfChord(commands, press("i", { meta: true }), true)?.id, "inbox");
  assert.equal(commandOfChord(commands, press("I", { control: true, shift: true }), false)?.id, "inbox");
  assert.equal(commandOfChord(commands, press("p", { meta: true }), true)?.id, "palette");
  assert.equal(commandOfChord(commands, press("k", { meta: true }), true), undefined);
  assert.equal(commandOfChord(registryOf(core, [], api).commands, press("p", { meta: true }), true), undefined, "without a palette plugin ⌘P is nobody's");
  console.log("ok   a chord runs the command that holds its key");
}
