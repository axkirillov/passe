import type { MenuItemConstructorOptions } from "electron";

export type TaskMenuActions = {
  newTask: () => void;
  inbox: () => void;
  palette: () => void;
  workflows: () => void;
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

export function taskMenu(actions: TaskMenuActions): MenuItemConstructorOptions[] {
  return [
    { label: "New Task", accelerator: "CmdOrCtrl+N", click: actions.newTask },
    { label: "Inbox", accelerator: "CmdOrCtrl+I", click: actions.inbox },
    { label: "Command Palette…", accelerator: "CmdOrCtrl+P", click: actions.palette },
    { label: "Workflows…", click: actions.workflows },
    { label: "Themes…", click: actions.themes },
    { label: "Plugin Settings…", click: actions.plugins },
    { label: "Models…", click: actions.models },
    { label: "Prices…", click: actions.prices },
    { label: "Settings…", click: actions.settings },
    { label: "Token Usage…", click: actions.usage },
    { type: "separator" },
    ...actions.updates,
    { label: "Restart tmux Server…", click: actions.restartTmux },
    { label: "Install Update", click: actions.installUpdate },
  ];
}
