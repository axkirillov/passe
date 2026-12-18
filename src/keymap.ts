export type Press = { key: string; code?: string; meta?: boolean; control?: boolean; shift?: boolean; alt?: boolean };
export type ActionKeys = Record<string, string[]>;

type Parsed = { cmd: boolean; ctrl: boolean; shift: boolean; alt: boolean; key: string };

const modifiers = ["Cmd", "Ctrl", "Shift", "Alt"] as const;
const namedKeys = ["Enter", "Escape", "Tab", "Backspace", "Delete", "Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"] as const;
const symbols: Record<string, string> = {
  Enter: "↵",
  Escape: "esc",
  Tab: "⇥",
  Backspace: "⌫",
  Delete: "⌦",
  Space: "space",
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
};
const accelerators: Record<string, string> = {
  Escape: "Esc",
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
};

export function parseKey(spec: string): Parsed | string {
  const parts = spec.split("+");
  const key = parts.pop() ?? "";
  const held = new Set<string>();
  for (const part of parts) {
    if (!modifiers.includes(part as typeof modifiers[number])) return `"${spec}": ${part} is not one of ${modifiers.join(", ")}.`;
    if (held.has(part)) return `"${spec}" names ${part} twice.`;
    held.add(part);
  }
  if (!namedKeys.includes(key as typeof namedKeys[number]) && !/^[a-z0-9]$/.test(key.toLowerCase())) {
    return `"${spec}": ${key || "the key"} must be one letter or digit, or one of ${namedKeys.join(", ")}.`;
  }
  return { cmd: held.has("Cmd"), ctrl: held.has("Ctrl"), shift: held.has("Shift"), alt: held.has("Alt"), key: key.length === 1 ? key.toLowerCase() : key };
}

export function actionKeysOf(value: unknown, actions: readonly string[]): ActionKeys | string {
  if (value === undefined) return {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return "keys must map action names to lists of keys.";
  const keys: ActionKeys = {};
  for (const [action, list] of Object.entries(value)) {
    if (!actions.includes(action)) return `keys: ${action} is not one of ${actions.join(", ")}.`;
    if (!Array.isArray(list) || !list.every((spec) => typeof spec === "string")) return `keys: ${action} must be a list of keys.`;
    for (const spec of list) {
      const parsed = parseKey(spec);
      if (typeof parsed === "string") return `keys: ${parsed}`;
    }
    keys[action] = list;
  }
  return keys;
}

function keyName(press: Press): string {
  if (press.key === " ") return "Space";
  return press.key.length === 1 ? press.key.toLowerCase() : press.key;
}

export function pressed(press: Press, spec: string, mac: boolean): boolean {
  const parsed = parseKey(spec);
  if (typeof parsed === "string") return false;
  const meta = parsed.cmd && mac;
  const control = parsed.ctrl || (parsed.cmd && !mac);
  const shift = parsed.shift || (parsed.cmd && !mac);
  if (!!press.meta !== meta || !!press.control !== control || !!press.alt !== parsed.alt) return false;
  if (parsed.key.length === 1) {
    if (!!press.shift !== shift) return false;
    const code = /^[a-z]$/.test(parsed.key) ? `Key${parsed.key.toUpperCase()}` : `Digit${parsed.key}`;
    if (press.code === code) return true;
    return keyName(press) === parsed.key || (parsed.key === "j" && press.control === true && press.key === "\n");
  }
  if (!!press.shift !== shift) return false;
  return keyName(press) === parsed.key;
}

export function actionOf<A extends string>(press: Press, keys: ActionKeys, among: readonly A[], mac: boolean): A | undefined {
  return among.find((action) => (keys[action] ?? []).some((spec) => pressed(press, spec, mac)));
}

export function keyLabel(spec: string, mac: boolean): string {
  const parsed = parseKey(spec);
  if (typeof parsed === "string") return spec;
  const held = `${parsed.ctrl || (parsed.cmd && !mac) ? "⌃" : ""}${parsed.alt ? "⌥" : ""}${parsed.shift || (parsed.cmd && !mac) ? "⇧" : ""}${parsed.cmd && mac ? "⌘" : ""}`;
  const key = symbols[parsed.key] ?? (held ? parsed.key.toUpperCase() : parsed.key);
  return `${held}${key}`;
}

export function accelerator(keys: ActionKeys, action: string): string | undefined {
  const spec = keys[action]?.[0];
  if (!spec) return undefined;
  const parsed = parseKey(spec);
  if (typeof parsed === "string") return undefined;
  const held = [parsed.cmd && "CmdOrCtrl", parsed.ctrl && "Ctrl", parsed.alt && "Alt", parsed.shift && "Shift"].filter(Boolean);
  return [...held, accelerators[parsed.key] ?? (parsed.key.length === 1 ? parsed.key.toUpperCase() : parsed.key)].join("+");
}
