import type { ActivityUpdate } from "./activity.ts";
import type { Chord } from "./chord.ts";

export type CommandResult = { ok: true; note?: string } | { ok: false; why: string };
export type CommandApi = {
  taskHome: string;
  startTask(start: unknown): Promise<unknown>;
  post(update: ActivityUpdate): void;
  openPalette(): void;
};
export type PluginCommand = {
  id: string;
  name: string;
  says?: string;
  run(passe: CommandApi): CommandResult | void | Promise<CommandResult | void>;
};

export type CommandGroup = "passe" | "plugins" | "upkeep";
export type Command = {
  id: string;
  name: string;
  says: string;
  group: CommandGroup;
  from: string;
  key?: string;
  run(): CommandResult | void | Promise<CommandResult | void>;
};
export type CommandSource = { name: string; commands: readonly PluginCommand[]; keys?: Record<string, string> };
export type Registry = { commands: Command[]; problems: string[] };

export const systemKeys = ["a", "c", "h", "q", "v", "w", "x", "z"] as const;
const idPattern = /^[a-z][a-z0-9-]*$/;

export function pluginCommandsOf(value: unknown): PluginCommand[] | string | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) return "commands must be an array.";
  const seen = new Set<string>();
  for (const one of value) {
    if (!one || typeof one !== "object") return "each command must be an object.";
    const { id, name, says, run } = one as Record<string, unknown>;
    if (typeof id !== "string" || !idPattern.test(id)) return "a command id must be lowercase letters, digits, and hyphens, starting with a letter.";
    if (seen.has(id)) return `command ${id} is listed twice.`;
    seen.add(id);
    if (typeof name !== "string" || !name.trim()) return `command ${id} needs a name.`;
    if (says !== undefined && typeof says !== "string") return `command ${id}: says must be text.`;
    if (typeof run !== "function") return `command ${id} needs a run function.`;
  }
  return value as PluginCommand[];
}

export function commandKeysOf(value: unknown): Record<string, string> | string | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) return "commands in plugin.json must map command IDs to letters.";
  const keys: Record<string, string> = {};
  for (const [id, key] of Object.entries(value)) {
    if (typeof key !== "string" || !/^[a-z0-9]$/.test(key)) return `commands.${id} in plugin.json must be one lowercase letter or digit.`;
    keys[id] = key;
  }
  return keys;
}

export function registryOf(core: readonly Command[], sources: readonly CommandSource[], api: () => CommandApi): Registry {
  const problems: string[] = [];
  const commands: Command[] = [...core];
  const byId = new Map(core.map((c) => [c.id, "passe"]));
  const byKey = new Map<string, string>(core.flatMap((c) => (c.key ? [[c.key, c.name]] : [])));
  for (const key of systemKeys) byKey.set(key, "the system menus");
  const upkeep = commands.findIndex((c) => c.group === "upkeep");
  const added: Command[] = [];
  for (const source of sources) {
    for (const id of Object.keys(source.keys ?? {})) {
      if (!source.commands.some((c) => c.id === id)) problems.push(`plugin ${source.name}: plugin.json gives a key to ${id}, which the plugin does not register.`);
    }
    for (const c of source.commands) {
      const owner = byId.get(c.id);
      if (owner) {
        problems.push(`plugin ${source.name}: command ${c.id} is already registered by ${owner}.`);
        continue;
      }
      byId.set(c.id, `plugin ${source.name}`);
      let key = source.keys?.[c.id];
      const holder = key ? byKey.get(key) : undefined;
      if (key && holder) {
        problems.push(`plugin ${source.name}: ${c.name} cannot have ${keyName(key, true)}, which ${holder} uses.`);
        key = undefined;
      }
      if (key) byKey.set(key, c.name);
      added.push({
        id: c.id,
        name: c.name,
        says: c.says ?? "",
        group: "plugins",
        from: source.name,
        ...(key && { key }),
        run: () => c.run(api()),
      });
    }
  }
  commands.splice(upkeep === -1 ? commands.length : upkeep, 0, ...added);
  return { commands, problems };
}

export function letterOfChord(press: Chord, mac: boolean): string | undefined {
  if (press.type !== "keyDown" || press.alt) return undefined;
  const held = mac ? press.meta && !press.control && !press.shift : press.control && press.shift && !press.meta;
  if (!held) return undefined;
  const code = press.code?.match(/^(?:Key([A-Z])|Digit([0-9]))$/);
  const letter = code ? (code[1] ?? code[2]).toLowerCase() : press.key.toLowerCase();
  return /^[a-z0-9]$/.test(letter) ? letter : undefined;
}

export function commandOfChord(commands: readonly Command[], press: Chord, mac: boolean): Command | undefined {
  const letter = letterOfChord(press, mac);
  return letter ? commands.find((c) => c.key === letter) : undefined;
}

export function keyName(key: string, mac: boolean): string {
  return mac ? `⌘${key.toUpperCase()}` : `⌃⇧${key.toUpperCase()}`;
}

export function acceleratorOf(key: string, mac: boolean): string {
  return mac ? `Cmd+${key.toUpperCase()}` : `Ctrl+Shift+${key.toUpperCase()}`;
}

export function registrySignature(commands: readonly Command[]): string {
  return JSON.stringify(commands.map((c) => [c.id, c.name, c.group, c.key ?? ""]));
}
