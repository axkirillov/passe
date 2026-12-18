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
  "Models…",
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
