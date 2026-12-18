import type { ActivityUpdate } from "./activity.ts";
import type { Chord } from "./chord.ts";
import { keyLabel, parseKey, pressed, type ActionKeys } from "./keymap.ts";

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
  keys?: string[];
  run(): CommandResult | void | Promise<CommandResult | void>;
};
export type CommandSource = { name: string; commands: readonly PluginCommand[]; keys?: ActionKeys };
export type Registry = { commands: Command[]; problems: string[] };

export const systemKeys = ["Cmd+A", "Cmd+C", "Cmd+H", "Cmd+Q", "Cmd+V", "Cmd+W", "Cmd+X", "Cmd+Z"] as const;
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

export function commandKeysOf(value: unknown): ActionKeys | string | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) return "commands in plugin.json must map command IDs to lists of keys.";
  const keys: ActionKeys = {};
  for (const [id, list] of Object.entries(value)) {
    if (!Array.isArray(list) || !list.every((spec) => typeof spec === "string")) return `commands.${id} in plugin.json must be a list of keys.`;
    for (const spec of list) {
      const parsed = parseKey(spec);
      if (typeof parsed === "string") return `commands.${id} in plugin.json: ${parsed}`;
      if (!parsed.cmd && !parsed.ctrl) return `commands.${id} in plugin.json: "${spec}" must hold Cmd or Ctrl, so typing is never taken for a command.`;
    }
    keys[id] = list;
  }
  return keys;
}

function sameKey(spec: string): string {
  const parsed = parseKey(spec);
  return typeof parsed === "string" ? spec : JSON.stringify(parsed);
}

export function registryOf(core: readonly Command[], sources: readonly CommandSource[], api: () => CommandApi): Registry {
  const problems: string[] = [];
  const commands: Command[] = [...core];
  const byId = new Map(core.map((c) => [c.id, "passe"]));
  const byKey = new Map<string, string>(core.flatMap((c) => (c.keys ?? []).map((spec): [string, string] => [sameKey(spec), c.name])));
  for (const spec of systemKeys) byKey.set(sameKey(spec), "the system menus");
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
      const keys: string[] = [];
      for (const spec of source.keys?.[c.id] ?? []) {
        const holder = byKey.get(sameKey(spec));
        if (holder) {
          problems.push(`plugin ${source.name}: ${c.name} cannot have ${keyLabel(spec, true)}, which ${holder} uses.`);
          continue;
        }
        byKey.set(sameKey(spec), c.name);
        keys.push(spec);
      }
      added.push({
        id: c.id,
        name: c.name,
        says: c.says ?? "",
        group: "plugins",
        from: source.name,
        ...(keys.length > 0 && { keys }),
        run: () => c.run(api()),
      });
    }
  }
  commands.splice(upkeep === -1 ? commands.length : upkeep, 0, ...added);
  return { commands, problems };
}

export function commandOfChord(commands: readonly Command[], press: Chord, mac: boolean): Command | undefined {
  if (press.type !== "keyDown") return undefined;
  return commands.find((c) => (c.keys ?? []).some((spec) => pressed(press, spec, mac)));
}

export function registrySignature(commands: readonly Command[]): string {
  return JSON.stringify(commands.map((c) => [c.id, c.name, c.group, c.keys ?? []]));
}
