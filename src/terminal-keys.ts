export type TerminalKey = { type: string; key: string; code?: string; control?: boolean; meta?: boolean; alt?: boolean; shift?: boolean };

export function terminalKey(input: TerminalKey, focused: boolean): "swap" | "close" | null {
  if (input.type !== "keyDown" || input.alt || input.shift) return null;
  if (input.meta && !input.control && input.code === "Backquote") return "swap";
  if (focused && input.meta && !input.control && input.key.toLowerCase() === "w") return "close";
  return null;
}
