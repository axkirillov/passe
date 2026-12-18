import type { MenuItemConstructorOptions } from "electron";

import type { Command } from "./commands.ts";
import { accelerator } from "./keymap.ts";

export function taskMenu(commands: readonly Command[], run: (command: Command) => void): MenuItemConstructorOptions[] {
  const items: MenuItemConstructorOptions[] = [];
  let group: Command["group"] | undefined;
  for (const command of commands) {
    if (group && command.group !== group) items.push({ type: "separator" });
    group = command.group;
    const key = accelerator({ [command.id]: command.keys ?? [] }, command.id);
    items.push({ label: command.name, ...(key && { accelerator: key }), click: () => run(command) });
  }
  return items;
}
