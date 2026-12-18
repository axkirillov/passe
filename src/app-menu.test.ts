import assert from "node:assert/strict";

import { taskMenu } from "./app-menu.ts";
import { registryOf, type Command } from "./commands.ts";
import { coreCommands, describedOnly } from "./core-commands.ts";

const core = coreCommands(describedOnly, [{ id: "pi", label: "Update Pi", run: () => {} }]);
const { commands } = registryOf(core, [
  { name: "palette", commands: [{ id: "palette", name: "Command Palette…", run: () => {} }], keys: { palette: "p" } },
  { name: "notes", commands: [{ id: "standup", name: "Standup", run: () => {} }] },
], () => ({ taskHome: "", startTask: async () => ({}), post: () => {}, openPalette: () => {} }));
const ran: string[] = [];
const items = taskMenu(commands, (command: Command) => ran.push(command.id), true);

assert.deepEqual(items.map((item) => item.type === "separator" ? "-" : item.label), [
  "New Task",
  "Inbox",
  "Tasks",
  "Artifacts",
  "Worktrees",
  "Workflows…",
  "Themes…",
  "Models…",
  "Prices…",
  "Settings…",
  "Token Usage…",
  "-",
  "Command Palette…",
  "Standup",
  "-",
  "Update Pi",
  "Restart tmux Server…",
  "Install Update",
]);
console.log("ok   the Task menu lists the registry: passe's commands, then plugin commands, then upkeep");

assert.deepEqual(items.filter((item) => item.accelerator).map((item) => [item.label, item.accelerator]), [["New Task", "Cmd+N"], ["Inbox", "Cmd+I"], ["Command Palette…", "Cmd+P"]]);
assert.equal(taskMenu(commands, () => {}, false).find((item) => item.label === "Command Palette…")?.accelerator, "Ctrl+Shift+P");
console.log("ok   a command's key is its menu shortcut");

for (const item of items) {
  if (typeof item.click === "function") (item.click as () => void)();
}
assert.deepEqual(ran, commands.map((command) => command.id));
console.log("ok   every Task item runs its command");

assert.deepEqual(taskMenu(registryOf(core, [], () => { throw new Error("unused"); }).commands, () => {}, true).filter((item) => item.type === "separator").length, 1);
console.log("ok   with no plugin commands there is one separator, before upkeep");
