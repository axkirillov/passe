import type { MenuItemConstructorOptions } from "electron";

import { acceleratorOf, type Command } from "./commands.ts";

export function taskMenu(commands: readonly Command[], run: (command: Command) => void, mac: boolean): MenuItemConstructorOptions[] {
  const items: MenuItemConstructorOptions[] = [];
  let group: Command["group"] | undefined;
  for (const command of commands) {
    if (group && command.group !== group) items.push({ type: "separator" });
    group = command.group;
    items.push({ label: command.name, ...(command.key && { accelerator: acceleratorOf(command.key, mac) }), click: () => run(command) });
  }
  return items;
}
