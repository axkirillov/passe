import type { Command } from "./commands.ts";

export type PaletteEntry = { id: string; name: string; says: string; keys?: string[] };
export type PaletteChoice = { id: string; letter?: string };
export type PluginPalette = { rows(commands: PaletteEntry[], settings: unknown): PaletteChoice[] };
export type PaletteRow = { id: string; name: string; says: string; letter?: string };
export type Palette = { rows: PaletteRow[]; problems: string[] };

export function paletteOf(value: unknown): PluginPalette | string | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object") return "palette must be an object.";
  if (typeof (value as Record<string, unknown>).rows !== "function") return "palette needs a rows function.";
  return value as PluginPalette;
}

export function paletteRows(commands: readonly Command[], provider: { name: string; palette: PluginPalette; settings: unknown; problem?: string }): Palette {
  const shown = rowsOf(commands, provider);
  return provider.problem ? { rows: shown.rows, problems: [provider.problem, ...shown.problems] } : shown;
}

function rowsOf(commands: readonly Command[], provider: { name: string; palette: PluginPalette; settings: unknown }): Palette {
  const entries = commands.map(({ id, name, says, keys }) => ({ id, name, says, ...(keys && { keys: [...keys] }) }));
  let chosen: unknown;
  try {
    chosen = provider.palette.rows(entries.map((e) => ({ ...e })), provider.settings);
  } catch (e) {
    return { rows: entries.map(({ id, name, says }) => ({ id, name, says })), problems: [`plugin ${provider.name}: palette rows failed: ${e instanceof Error ? e.message : String(e)}`] };
  }
  if (!Array.isArray(chosen)) return { rows: entries.map(({ id, name, says }) => ({ id, name, says })), problems: [`plugin ${provider.name}: palette rows must return an array.`] };
  const problems: string[] = [];
  const rows: PaletteRow[] = [];
  const letters = new Map<string, string>();
  for (const one of chosen) {
    const { id, letter } = (one ?? {}) as Partial<PaletteChoice>;
    const entry = entries.find((e) => e.id === id);
    if (!entry) {
      problems.push(`plugin ${provider.name}: the palette lists ${String(id)}, which no one registers.`);
      continue;
    }
    if (rows.some((r) => r.id === entry.id)) continue;
    const row: PaletteRow = { id: entry.id, name: entry.name, says: entry.says };
    if (letter !== undefined) {
      const holder = typeof letter === "string" ? letters.get(letter) : undefined;
      if (typeof letter !== "string" || !/^[a-z0-9]$/.test(letter)) problems.push(`plugin ${provider.name}: the palette letter for ${entry.id} must be one lowercase letter or digit.`);
      else if (holder) problems.push(`plugin ${provider.name}: ${entry.name} and ${holder} both use ${letter} in the palette; only ${holder} has it.`);
      else {
        letters.set(letter, entry.name);
        row.letter = letter;
      }
    }
    rows.push(row);
  }
  return { rows, problems };
}

export function commandOfLetter(key: string, rows: readonly PaletteRow[]): PaletteRow | undefined {
  const letter = key.toLowerCase();
  return rows.find((r) => r.letter === letter);
}

export function plainPalette(rows: readonly PaletteRow[]): string {
  const lines = [`PASSE PALETTE — ${rows.length} commands`, ""];
  const wide = Math.max(0, ...rows.map((r) => r.name.length));
  for (const r of rows) lines.push(`  ${r.letter ?? " "}  ${r.name.padEnd(wide)}   ${r.says}`.trimEnd());
  return lines.join("\n");
}
