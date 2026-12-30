import type { Command } from "./commands.ts";
import type { PaletteChoice, PaletteEntry, PaletteTyping, PluginPalette } from "./plugin-api.ts";

export type { PaletteChoice, PaletteEntry, PaletteTyping, PluginPalette };
export type PaletteRow = { id: string; name: string; says: string; letter?: string };
export type Palette = { rows: PaletteRow[]; typing: PaletteTyping; problems: string[] };
type Provider = { name: string; palette: PluginPalette; settings: unknown };

export function paletteOf(value: unknown): PluginPalette | string | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object") return "palette must be an object.";
  const { rows, typing } = value as Record<string, unknown>;
  if (typeof rows !== "function") return "palette needs a rows function.";
  if (typing !== undefined && typeof typing !== "function") return "palette typing must be a function.";
  return value as PluginPalette;
}

export function paletteRows(commands: readonly Command[], provider: Provider & { problem?: string }): Palette {
  const { rows, problems } = rowsOf(commands, provider);
  const { typing, problem } = typingOf(provider);
  return { rows, typing, problems: [provider.problem, ...problems, problem].filter((said) => said !== undefined) };
}

function typingOf({ name, palette, settings }: Provider): { typing: PaletteTyping; problem?: string } {
  if (!palette.typing) return { typing: "search" };
  let typing: unknown;
  try {
    typing = palette.typing(settings);
  } catch (e) {
    return { typing: "search", problem: `plugin ${name}: palette typing failed: ${e instanceof Error ? e.message : String(e)}` };
  }
  if (typing === "search" || typing === "letters") return { typing };
  return { typing: "search", problem: `plugin ${name}: palette typing must be "search" or "letters".` };
}

function rowsOf(commands: readonly Command[], provider: Provider): Omit<Palette, "typing"> {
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

export function termsOf(query: string): string[] {
  return query.toLowerCase().split(/\s+/).filter(Boolean);
}

export function searchPalette(rows: readonly PaletteRow[], query: string): PaletteRow[] {
  const terms = termsOf(query);
  if (terms.length === 0) return [...rows];
  return rows
    .flatMap((row) => {
      const rank = rankOf(row, terms);
      return rank === undefined ? [] : [{ row, rank }];
    })
    .sort((a, b) => a.rank - b.rank)
    .map(({ row }) => row);
}

function rankOf(row: PaletteRow, terms: readonly string[]): number | undefined {
  const name = row.name.toLowerCase();
  const words = name.split(/\s+/);
  if (terms.length === 1 && terms[0] === row.letter) return 0;
  if (name.startsWith(terms.join(" "))) return 1;
  if (terms.every((term) => words.some((word) => word.startsWith(term)))) return 2;
  if (terms.every((term) => name.includes(term))) return 3;
  const said = `${name} ${row.says.toLowerCase()}`;
  return terms.every((term) => said.includes(term)) ? 4 : undefined;
}

export function plainPalette(rows: readonly PaletteRow[]): string {
  const lines = [`PASSE PALETTE — ${rows.length} commands`, ""];
  const wide = Math.max(0, ...rows.map((r) => r.name.length));
  for (const r of rows) lines.push(`  ${r.letter ?? " "}  ${r.name.padEnd(wide)}   ${r.says}`.trimEnd());
  return lines.join("\n");
}
