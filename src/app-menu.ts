import type { MenuItemConstructorOptions } from "electron";

export type TaskMenuActions = {
  newTask: () => void;
  inbox: () => void;
  palette: () => void;
  workflows?: () => void;
  themes: () => void;
  plugins: () => void;
  models: () => void;
  prices: () => void;
  usage: () => void;
  settings: () => void;
  updates: { label: string; click: () => void }[];
  restartTmux: () => void;
  installUpdate: () => void;
};

export function taskMenu(actions: TaskMenuActions, keys: { newTask?: string; inbox?: string } = {}): MenuItemConstructorOptions[] {
  return [
    { label: "New Task", ...(keys.newTask && { accelerator: keys.newTask }), click: actions.newTask },
    { label: "Inbox", ...(keys.inbox && { accelerator: keys.inbox }), click: actions.inbox },
    { label: "Command Palette…", accelerator: "CmdOrCtrl+P", click: actions.palette },
    ...(actions.workflows ? [{ label: "Workflows…", click: actions.workflows }] : []),
    { label: "Themes…", click: actions.themes },
    { label: "Plugin Settings…", click: actions.plugins },
    { label: "Aliases…", click: actions.models },
    { label: "Prices…", click: actions.prices },
    { label: "Settings…", click: actions.settings },
    { label: "Token Usage…", click: actions.usage },
    { type: "separator" },
    ...actions.updates,
    { label: "Restart tmux Server…", click: actions.restartTmux },
    { label: "Install Update", click: actions.installUpdate },
  ];
}
