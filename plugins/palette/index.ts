import type { PaletteTyping, PluginCommand, PluginPalette } from "passe/plugin-api";

export const commands: PluginCommand[] = [
  {
    id: "palette",
    name: "Command Palette…",
    says: "every command passe and its plugins registered",
    run(passe) {
      passe.openPalette();
    },
  },
];

function lettersOf(settings: unknown): Record<string, string> {
  if (!settings || typeof settings !== "object") return {};
  const letters = (settings as { letters?: unknown }).letters;
  if (!letters || typeof letters !== "object" || Array.isArray(letters)) return {};
  return Object.fromEntries(Object.entries(letters).filter((pair): pair is [string, string] => typeof pair[1] === "string"));
}

export const palette: PluginPalette = {
  rows(all, settings) {
    const letters = lettersOf(settings);
    return all.filter(c => c.id !== "palette").map(c => ({ id: c.id, ...(letters[c.id] && { letter: letters[c.id] }) }));
  },
  typing(settings) {
    const typing = settings && typeof settings === "object" ? (settings as { typing?: PaletteTyping }).typing : undefined;
    return typing ?? "search";
  },
};
