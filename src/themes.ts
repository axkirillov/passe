import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parse as parseYaml } from "yaml";

import { tilde } from "./about.ts";
import { colourNames, cssOf, macchiato, type ColourName, type Colours } from "./colours.ts";
import { themesDir } from "./paths.ts";

export type ThemeFile = { colours: Partial<Colours>; title?: string };
export type ThemeEntry = { name: string; file: string; title?: string; why?: string };
export type Loaded = { colours: Colours; css: string; trouble?: string };

export const defaultThemeName = "macchiato";
export const themeName = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

const hex = /^#[0-9a-fA-F]{6}$/;

export function themeText(title = "Macchiato", colours: Colours = macchiato): string {
  return [`name: ${title}`, ...colourNames.map((name) => `${name}: "${colours[name]}"`)].join("\n") + "\n";
}

export function parseTheme(text: string): ThemeFile | { why: string } {
  let value: unknown;
  try { value = parseYaml(text, { maxAliasCount: 0, uniqueKeys: true }); }
  catch (e) { return { why: e instanceof Error ? e.message.split("\n")[0] : String(e) }; }
  if (value === null || value === undefined) return { colours: {} };
  if (typeof value !== "object" || Array.isArray(value)) return { why: "a theme is a list of colours by name." };
  const colours: Partial<Colours> = {};
  let title: string | undefined;
  for (const [key, given] of Object.entries(value)) {
    if (key === "name") {
      if (typeof given !== "string") return { why: "name must be text." };
      title = given;
      continue;
    }
    if (!(colourNames as readonly string[]).includes(key)) return { why: `${key} is not a Catppuccin colour.` };
    if (typeof given !== "string" || !hex.test(given)) return { why: `${key} must be a colour like "#181926", in quotes.` };
    colours[key as ColourName] = given.toLowerCase();
  }
  return { colours, ...(title ? { title } : {}) };
}

export function loadTheme(name: string, dir = themesDir()): Loaded {
  const file = join(dir, `${name}.yaml`);
  const shown = tilde(file);
  const fallback = (trouble: string): Loaded => ({ colours: macchiato, css: cssOf(macchiato), trouble });
  let text: string;
  try { text = readFileSync(file, "utf8"); }
  catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return fallback(`There is no ${shown}.`);
    return fallback(`${shown} could not be read: ${e instanceof Error ? e.message : String(e)}`);
  }
  const parsed = parseTheme(text);
  if ("why" in parsed) return fallback(`${shown}: ${parsed.why}`);
  const colours = { ...macchiato, ...parsed.colours };
  return { colours, css: cssOf(colours) };
}

export function sowThemes(dir = themesDir()): void {
  mkdirSync(dir, { recursive: true });
  try { writeFileSync(join(dir, `${defaultThemeName}.yaml`), themeText(), { flag: "wx" }); }
  catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e; }
}

export function themeEntries(dir = themesDir()): ThemeEntry[] {
  let files: string[];
  try { files = readdirSync(dir).filter((f) => f.endsWith(".yaml")).sort(); }
  catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return []; throw e; }
  return files.map((f) => {
    const file = join(dir, f);
    const name = f.slice(0, -".yaml".length);
    if (!themeName.test(name)) return { name, file, why: "theme names must be letters, digits, dashes or underscores." };
    try {
      const parsed = parseTheme(readFileSync(file, "utf8"));
      return "why" in parsed ? { name, file, why: parsed.why } : { name, file, ...(parsed.title ? { title: parsed.title } : {}) };
    } catch (e) { return { name, file, why: e instanceof Error ? e.message : String(e) }; }
  });
}

export function themeProblems(text: string): { text: string }[] {
  const parsed = parseTheme(text);
  return "why" in parsed ? [{ text: `The file is not a valid theme: ${parsed.why}` }] : [];
}
