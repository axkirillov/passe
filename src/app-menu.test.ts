import assert from "node:assert/strict";

import { taskMenu, type TaskMenuActions } from "./app-menu.ts";

const called: string[] = [];
const actions: TaskMenuActions = {
  newTask: () => called.push("new task"),
  inbox: () => called.push("inbox"),
  palette: () => called.push("palette"),
  workflows: () => called.push("workflows"),
  themes: () => called.push("themes"),
  plugins: () => called.push("plugins"),
  models: () => called.push("models"),
  prices: () => called.push("prices"),
  usage: () => called.push("usage"),
  settings: () => called.push("settings"),
  updates: [{ label: "Update Pi", click: () => called.push("update pi") }],
  restartTmux: () => called.push("restart tmux"),
  installUpdate: () => called.push("install update"),
};
const items = taskMenu(actions);

assert.deepEqual(items.map((item) => item.type === "separator" ? "-" : item.label), [
  "New Task",
  "Inbox",
  "Command Palette…",
  "Workflows…",
  "Themes…",
  "Plugin Settings…",
  "Aliases…",
  "Prices…",
  "Settings…",
  "Token Usage…",
  "-",
  "Update Pi",
  "Restart tmux Server…",
  "Install Update",
]);
console.log("ok   Update Pi and Restart tmux Server sit above Install Update at the bottom of the Task menu");

for (const item of items) {
  if (typeof item.click === "function") (item.click as () => void)();
}
assert.deepEqual(called, ["new task", "inbox", "palette", "workflows", "themes", "plugins", "models", "prices", "settings", "usage", "update pi", "restart tmux", "install update"]);
console.log("ok   every Task item runs its assigned action");

for (const removed of [
  "Pause / Resume All Sessions",
  "Pause Now",
  "Switch Agents on Handoff",
  "Park Every Session",
  "Bring Back Everything That Was Open",
]) {
  assert.equal(items.some((item) => item.label === removed), false);
}
console.log("ok   the retired line-wide controls are absent from the Task menu");

const keyed = taskMenu(actions, { newTask: "CmdOrCtrl+N", inbox: "CmdOrCtrl+Shift+I" });
assert.equal(keyed[0]!.accelerator, "CmdOrCtrl+N");
assert.equal(keyed[1]!.accelerator, "CmdOrCtrl+Shift+I");
assert.equal(items[0]!.accelerator, undefined, "without a key in the keymap, New Task has no shortcut");
assert.equal(items[2]!.accelerator, "CmdOrCtrl+P");
console.log("ok   New Task and Inbox take their shortcuts from the new task card's keymap, and the palette keeps ⌘P");

{
  const { workflows: _, ...without } = actions;
  const labels = taskMenu(without).map((item) => item.type === "separator" ? "-" : item.label);
  assert.ok(!labels.includes("Workflows…"));
  assert.ok(labels.includes("Themes…"));
  console.log("ok   without a workflows plugin the Task menu has no Workflows… item");
}
