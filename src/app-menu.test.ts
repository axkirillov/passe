import assert from "node:assert/strict";

import { commands as tmuxCommands } from "../plugins/tmux/index.ts";
import { taskMenu } from "./app-menu.ts";
import { registryOf, type Command } from "./commands.ts";
import { coreCommands, describedOnly } from "./core-commands.ts";

const core = coreCommands(describedOnly, [{ id: "pi", label: "Update Pi", run: () => {} }], { "new-task": ["Cmd+N"], inbox: ["Cmd+Shift+I", "Cmd+I"] });
const { commands } = registryOf(core, [
  { name: "palette", commands: [{ id: "palette", name: "Command Palette…", run: () => {} }], keys: { palette: ["Cmd+P"] } },
  { name: "tmux", commands: tmuxCommands },
  { name: "notes", commands: [{ id: "standup", name: "Standup", run: () => {} }] },
], () => ({ taskHome: "", startTask: async () => ({}), post: () => {}, openPalette: () => {}, confirm: async () => false, paneServer: async () => { throw new Error("unused"); } }));
const ran: string[] = [];
const items = taskMenu(commands, (command: Command) => ran.push(command.id));

assert.deepEqual(items.map((item) => item.type === "separator" ? "-" : item.label), [
  "New Task",
  "Inbox",
  "Tasks",
  "Artifacts",
  "Worktrees",
  "Workflows…",
  "Themes…",
  "Plugin Settings…",
  "Settings…",
  "Token Usage…",
  "-",
  "Command Palette…",
  "Restart tmux Server…",
  "Standup",
  "-",
  "Update Pi",
  "Install Update",
]);
console.log("ok   the Task menu lists the registry: passe's commands, then plugin commands, then upkeep");

assert.deepEqual(items.filter((item) => item.accelerator).map((item) => [item.label, item.accelerator]), [["New Task", "CmdOrCtrl+N"], ["Inbox", "CmdOrCtrl+Shift+I"], ["Command Palette…", "CmdOrCtrl+P"]]);
console.log("ok   a command's first key is its menu shortcut");

const unkeyed = taskMenu(registryOf(coreCommands(describedOnly), [], () => { throw new Error("unused"); }).commands, () => {});
assert.ok(!unkeyed.some(item => item.label === "Restart tmux Server…"));
assert.equal(unkeyed[0]!.accelerator, undefined, "without a key in the new task card's keymap, New Task has no shortcut");
console.log("ok   New Task and Inbox take their shortcuts from the new task card's keymap");

for (const item of items) {
  if (typeof item.click === "function") (item.click as () => void)();
}
assert.deepEqual(ran, commands.map((command) => command.id));
console.log("ok   every Task item runs its command");

assert.equal(unkeyed.filter((item) => item.type === "separator").length, 1);
console.log("ok   with no plugin commands there is one separator, before upkeep");

for (const removed of [
  "Aliases…",
  "Pause / Resume All Sessions",
  "Pause Now",
  "Switch Agents on Handoff",
  "Park Every Session",
  "Bring Back Everything That Was Open",
]) {
  assert.equal(items.some((item) => item.label === removed), false);
}
console.log("ok   the retired line-wide controls are absent from the Task menu");

{
  const { workflows: _, ...withoutWorkflows } = describedOnly;
  const labels = taskMenu(registryOf(coreCommands(withoutWorkflows), [], () => { throw new Error("unused"); }).commands, () => {}).map((item) => item.type === "separator" ? "-" : item.label);
  assert.ok(!labels.includes("Workflows…"));
  assert.ok(labels.includes("Themes…"));
  console.log("ok   without a workflows plugin the Task menu has no Workflows… item");
}
