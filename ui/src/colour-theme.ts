import type { ITheme } from "@xterm/xterm";

import { macchiato, type ColourName } from "../../src/colours.ts";

function colour(name: ColourName): string {
  return getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim() || macchiato[name];
}

export function followTheme(draw: () => void): void {
  window.addEventListener("passe:theme", draw);
}

export function terminalTheme(): ITheme {
  return {
    background: colour("base"), foreground: colour("text"), cursor: colour("rosewater"), cursorAccent: colour("base"),
    selectionBackground: colour("surface2"), selectionForeground: colour("text"),
    black: colour("surface1"), red: colour("red"), green: colour("green"), yellow: colour("yellow"),
    blue: colour("blue"), magenta: colour("pink"), cyan: colour("teal"), white: colour("subtext1"),
    brightBlack: colour("surface2"), brightRed: colour("red"), brightGreen: colour("green"), brightYellow: colour("yellow"),
    brightBlue: colour("blue"), brightMagenta: colour("pink"), brightCyan: colour("teal"), brightWhite: colour("subtext0"),
  };
}

export function fileEditorTheme(): ITheme {
  return { background: colour("base"), foreground: colour("text"), cursor: colour("rosewater"), selectionBackground: colour("surface2") };
}
