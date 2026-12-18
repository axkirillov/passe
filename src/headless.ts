import { passEnv } from "./pass-env.ts";
import { rehearsing } from "@axkirillov/relay-contract/paths";

export type Headless = "on" | "off" | "refused";

export function headless(): Headless {
  if (!passEnv("HEADLESS")) return "off";
  return rehearsing() ? "on" : "refused";
}

export function round(): Headless {
  if (passEnv("HEADLESS")) return headless();
  if (!passEnv("ROUND")) return "off";
  return rehearsing() ? "on" : "refused";
}

export type Command =
  | { do: "compose" }
  | { do: "logs" }
  | { do: "worktrees" }
  | { do: "palette" }
  | { do: "workflows" }
  | { do: "themes" }
  | { do: "plugins" }
  | { do: "models" }
  | { do: "plugin"; name: string }
  | { do: "run"; id: string }
  | { do: "esc" }
  | { do: "shut" }
  | { do: "press"; keyCode: string; modifiers: string[] }
  | { do: "type"; text: string }
  | { do: "caret"; at: number }
  | { do: "state" }
  | { do: "ask"; view: string; js: string }
  | { do: "focus"; view: string }
  | { do: "menu"; row: string }
  | { do: "quit" }
  | { do: "unknown"; said: string };

export function commandOf(line: string): Command | null {
  const said = line.trim();
  if (!said || said.startsWith("#")) return null;
  const space = said.indexOf(" ");
  const verb = space === -1 ? said : said.slice(0, space);
  const rest = space === -1 ? "" : said.slice(space + 1);
  switch (verb) {
    case "compose":
      return { do: "compose" };
    case "logs":
      return { do: "logs" };
    case "worktrees":
      return { do: "worktrees" };
    case "palette":
      return { do: "palette" };
    case "workflows":
      return { do: "workflows" };
    case "themes":
      return { do: "themes" };
    case "plugins":
      return { do: "plugins" };
    case "models":
      return { do: "models" };
    case "plugin":
      return rest ? { do: "plugin", name: rest } : { do: "unknown", said };
    case "run":
      return rest ? { do: "run", id: rest } : { do: "unknown", said };
    case "esc":
      return { do: "esc" };
    case "shut":
      return { do: "shut" };
    case "press":
      return pressOf(rest) ?? { do: "unknown", said };
    case "type":
      return { do: "type", text: rest };
    case "caret": {
      const at = Number(rest);
      return rest !== "" && Number.isInteger(at) && at >= 0 ? { do: "caret", at } : { do: "unknown", said };
    }
    case "state":
      return { do: "state" };
    case "ask": {
      const cut = rest.indexOf(" ");
      if (cut === -1) return { do: "unknown", said };
      return { do: "ask", view: rest.slice(0, cut), js: rest.slice(cut + 1) };
    }
    case "focus":
      return rest ? { do: "focus", view: rest } : { do: "unknown", said };
    case "menu":
      return rest ? { do: "menu", row: rest } : { do: "unknown", said };
    case "quit":
      return { do: "quit" };
    default:
      return { do: "unknown", said };
  }
}

const held: Record<string, string> = {
  cmd: "meta",
  command: "meta",
  meta: "meta",
  ctrl: "control",
  control: "control",
  shift: "shift",
  alt: "alt",
  opt: "alt",
  option: "alt",
};

const named: Record<string, string> = {
  esc: "Escape",
  escape: "Escape",
  tab: "Tab",
  enter: "Return",
  ret: "Return",
  up: "Up",
  down: "Down",
  space: "Space",
};

export function pressOf(said: string): { do: "press"; keyCode: string; modifiers: string[] } | null {
  const parts = said.trim().toLowerCase().split("+").filter(Boolean);
  const key = parts.pop();
  if (!key) return null;
  const modifiers: string[] = [];
  for (const p of parts) {
    const mod = held[p];
    if (!mod || modifiers.includes(mod)) return null;
    modifiers.push(mod);
  }
  const keyCode = named[key] ?? (key.length === 1 ? key : null);
  if (!keyCode) return null;
  return { do: "press", keyCode, modifiers };
}

export type Seen = {
  keys: boolean;
  at: string;
  caret: number | null;
};

export type Reading = {
  showing: string | null;
  composing: boolean;
  armed: boolean;
  browsing: boolean;
  pruning: boolean;
  paletting: boolean;
  acting: boolean;
  settling: boolean;
  editing: boolean;
  reading: string | null;
  up: boolean;
  surfaced: number;
  views: Partial<
    Record<"doc" | "compose" | "logs" | "worktrees" | "palette" | "actions" | "workflow" | "settings" | "read" | "line" | "terminal" | "editor", Seen>
  >;
};

export function speak(report: Reading, last: string | null): { line: string; kept: string } | null {
  const line = JSON.stringify(report);
  return line === last ? null : { line, kept: line };
}
