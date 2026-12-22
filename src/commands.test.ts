import assert from "node:assert/strict";

import type { Chord } from "./chord.ts";
import { commandKeysOf, commandOfChord, pluginCommandsOf, registryOf, type CommandApi, type CommandSource } from "./commands.ts";
import { coreCommands, describedOnly } from "./core-commands.ts";

const api = (): CommandApi => ({ taskHome: "/home", startTask: async () => ({}), post: () => {}, openPalette: () => {}, confirm: async () => false, paneServer: async () => { throw new Error("unused"); } });
const core = coreCommands(describedOnly, [{ id: "pi", label: "Update Pi", run: () => {} }], { "new-task": ["Cmd+N"], inbox: ["Cmd+I"] });

{
  const { commands, problems } = registryOf(core, [], api);
  assert.deepEqual(problems, []);
  assert.deepEqual(commands.map(c => c.id), [
    "new-task", "inbox", "tasks", "artifacts", "worktrees", "workflows", "themes", "plugin-settings", "settings", "usage",
    "update-pi", "install-update",
  ]);
  assert.deepEqual(commands.filter(c => c.keys).map(c => [c.id, c.keys]), [["new-task", ["Cmd+N"]], ["inbox", ["Cmd+I"]]]);
  console.log("ok   passe registers its own commands, with the new task card's ⌘N and ⌘I, and harness updates before the upkeep ones");
}

{
  const ran: string[] = [];
  const sources: CommandSource[] = [
    { name: "palette", commands: [{ id: "palette", name: "Command Palette…", run: (passe) => { passe.openPalette(); } }], keys: { palette: ["Cmd+P"] } },
    { name: "notes", commands: [{ id: "standup", name: "Standup", says: "today's notes", run: () => { ran.push("standup"); return { ok: true, note: "opened" }; } }], keys: { standup: ["Cmd+J", "Ctrl+Alt+J"] } },
  ];
  const { commands, problems } = registryOf(core, sources, () => ({ ...api(), openPalette: () => ran.push("palette") }));
  assert.deepEqual(problems, []);
  assert.deepEqual(commands.filter(c => c.group === "plugins").map(c => [c.id, c.from, c.keys]), [["palette", "palette", ["Cmd+P"]], ["standup", "notes", ["Cmd+J", "Ctrl+Alt+J"]]]);
  assert.equal(commands.findIndex(c => c.id === "palette"), commands.findIndex(c => c.id === "update-pi") - 2, "plugin commands sit between passe's and the upkeep ones");
  const standup = commands.find(c => c.id === "standup")!;
  assert.equal(commandOfChord(commands, { type: "keyDown", key: "j", control: true, alt: true }, false), standup);
  assert.equal(standup.says, "today's notes");
  assert.deepEqual(standup.run(), { ok: true, note: "opened" });
  commands.find(c => c.id === "palette")!.run();
  assert.deepEqual(ran, ["standup", "palette"]);
  console.log("ok   plugin commands join the registry with their keys from plugin.json and run with the passe API");
}

{
  const sources: CommandSource[] = [
    { name: "a", commands: [{ id: "tasks", name: "My tasks", run: () => {} }, { id: "one", name: "One", run: () => {} }], keys: { one: ["Cmd+N"], ghost: ["Cmd+G"] } },
    { name: "b", commands: [{ id: "one", name: "Other one", run: () => {} }, { id: "two", name: "Two", run: () => {} }, { id: "three", name: "Three", run: () => {} }], keys: { two: ["Cmd+Q"], three: ["Cmd+K", "Cmd+Shift+K"] } },
    { name: "c", commands: [{ id: "four", name: "Four", run: () => {} }], keys: { four: ["Cmd+K", "Ctrl+Alt+K"] } },
  ];
  const { commands, problems } = registryOf(core, sources, api, true);
  assert.deepEqual(problems, [
    "plugin a: plugin.json gives a key to ghost, which the plugin does not register.",
    "plugin a: command tasks is already registered by passe.",
    "plugin a: One cannot have ⌘N, which New Task uses.",
    "plugin b: command one is already registered by plugin a.",
    "plugin b: Two cannot have ⌘Q, which the system menu uses.",
    "plugin c: Four cannot have ⌘K, which Three uses.",
  ]);
  assert.equal(commands.find(c => c.id === "tasks")!.from, "passe");
  assert.deepEqual(commands.filter(c => c.group === "plugins").map(c => [c.id, c.from, c.keys ?? []]), [["one", "a", []], ["two", "b", []], ["three", "b", ["Cmd+K", "Cmd+Shift+K"]], ["four", "c", ["Ctrl+Alt+K"]]]);
  console.log("ok   a taken ID drops the later command, and a taken or system key is dropped from the command, each said once");
}

{
  const sources = [{ name: "notes", commands: [{ id: "notes", name: "Notes", run: () => {} }], keys: { notes: ["Ctrl+Shift+N"] } }];
  assert.deepEqual(registryOf(core, sources, api, true).problems, []);
  const { commands, problems } = registryOf(core, sources, api, false);
  assert.deepEqual(problems, ["plugin notes: Notes cannot have ⌃⇧N, which New Task uses."]);
  assert.equal(commands.find(c => c.id === "notes")!.keys, undefined);
  console.log("ok   Cmd and Ctrl+Shift collide off a Mac");
}

{
  assert.equal(pluginCommandsOf(undefined), undefined);
  assert.equal(pluginCommandsOf({}), "commands must be an array.");
  assert.equal(pluginCommandsOf([{ id: "Bad", name: "x", run: () => {} }]), "a command id must be lowercase letters, digits, and hyphens, starting with a letter.");
  assert.equal(pluginCommandsOf([{ id: "a", name: " ", run: () => {} }]), "command a needs a name.");
  assert.equal(pluginCommandsOf([{ id: "a", name: "A" }]), "command a needs a run function.");
  assert.equal(pluginCommandsOf([{ id: "a", name: "A", run: () => {} }, { id: "a", name: "B", run: () => {} }]), "command a is listed twice.");
  assert.equal(commandKeysOf({ a: "p" }), "commands.a in plugin.json must be a list of keys.");
  assert.equal(commandKeysOf({ a: ["Cmd+Hyper+P"] }), "commands.a in plugin.json: \"Cmd+Hyper+P\": Hyper is not one of Cmd, Ctrl, Shift, Alt.");
  assert.equal(commandKeysOf({ a: ["Shift+P"] }), "commands.a in plugin.json: \"Shift+P\" must hold Cmd or Ctrl, so typing is never taken for a command.");
  assert.deepEqual(commandKeysOf({ a: ["Cmd+X"], b: ["Ctrl+Alt+4", "Cmd+Enter"] }), { a: ["Cmd+X"], b: ["Ctrl+Alt+4", "Cmd+Enter"] });
  console.log("ok   malformed commands and command keys are refused with a reason");
}

const press = (key: string, more: Partial<Chord> = {}): Chord => ({ type: "keyDown", key, ...more });

{
  const { commands } = registryOf(core, [{ name: "palette", commands: [{ id: "palette", name: "Command Palette…", run: () => {} }], keys: { palette: ["Cmd+P"] } }], api);
  assert.equal(commandOfChord(commands, press("n", { meta: true }), true)?.id, "new-task");
  assert.equal(commandOfChord(commands, press("i", { meta: true }), true)?.id, "inbox");
  assert.equal(commandOfChord(commands, press("I", { control: true, shift: true }), false)?.id, "inbox");
  assert.equal(commandOfChord(commands, press("p", { meta: true }), true)?.id, "palette");
  assert.equal(commandOfChord(commands, press("π", { meta: true, code: "KeyP" }), true)?.id, "palette", "the code wins over a layout's key");
  assert.equal(commandOfChord(commands, press("P", { control: true, shift: true }), false)?.id, "palette", "off a Mac Cmd is ⌃⇧");
  assert.equal(commandOfChord(commands, press("p", { meta: true, shift: true }), true), undefined, "⌘⇧P is not ⌘P");
  assert.equal(commandOfChord(commands, press("p", { control: true }), false), undefined, "⌃P alone is the terminal's");
  assert.equal(commandOfChord(commands, press("p", { type: "keyUp", meta: true }), true), undefined, "letting go is not a press");
  assert.equal(commandOfChord(commands, press("k", { meta: true }), true), undefined);
  assert.equal(commandOfChord(registryOf(core, [], api).commands, press("p", { meta: true }), true), undefined, "without a palette plugin ⌘P is nobody's");
  console.log("ok   a chord runs the command that holds its key");
}
