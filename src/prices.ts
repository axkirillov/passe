import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { taskHome } from "./paths.ts";

export type Price = { input: number; output: number; cacheRead: number; cacheWrite5m: number; cacheWrite1h: number };
export type Prices = Record<string, Price>;

const fields = ["input", "output", "cacheRead", "cacheWrite5m", "cacheWrite1h"] as const;

function listed(input: number, output: number, cacheRead = input / 10): Price {
  return { input, output, cacheRead, cacheWrite5m: input * 1.25, cacheWrite1h: input * 2 };
}

export const defaultPrices: Prices = {
  "claude-opus-5-5": listed(4, 20, 0.2),
  "claude-fable-5-2": listed(8, 40, 0.2),
  "claude-sonnet-5-5": listed(2, 10, 0.1),
  "claude-haiku-5-5": listed(0.1, 0.5),
};

export function pricesFile(): string {
  return join(taskHome(), "prices.json");
}

export function defaultPricesText(): string {
  return JSON.stringify(defaultPrices, null, 2) + "\n";
}

export function sowPrices(file = pricesFile()): void {
  if (existsSync(file)) return;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, defaultPricesText(), { flag: "wx" });
}

export function loadPrices(file = pricesFile()): Prices {
  let text: string;
  try { text = readFileSync(file, "utf8"); }
  catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return defaultPrices;
    throw e;
  }
  try { return parsePrices(JSON.parse(text)); }
  catch (e) { throw new Error(`${file}: ${e instanceof Error ? e.message : String(e)}`); }
}

export function parsePrices(input: unknown): Prices {
  if (!isRecord(input)) throw new Error("expected an object of models.");
  const prices: Prices = {};
  for (const [model, price] of Object.entries(input)) {
    if (!isRecord(price)) throw new Error(`${model} must be an object of prices.`);
    const odd = Object.keys(price).filter(key => !(fields as readonly string[]).includes(key));
    if (odd.length) throw new Error(`unknown field ${model}.${odd[0]}.`);
    const each = {} as Price;
    for (const field of fields) {
      const value = price[field];
      if (typeof value !== "number" || !Number.isFinite(value) || value < 0) throw new Error(`${model}.${field} must be dollars per million tokens, 0 or more.`);
      each[field] = value;
    }
    prices[model] = each;
  }
  return prices;
}

export function pricesProblems(text: string): { text: string }[] {
  try {
    parsePrices(JSON.parse(text));
    return [];
  } catch (e) {
    return [{ text: `The file is not valid prices: ${e instanceof Error ? e.message : String(e)}` }];
  }
}

export function priceOf(prices: Prices, model: string): Price | undefined {
  if (prices[model]) return prices[model];
  const base = Object.keys(prices).filter(name => model.startsWith(name)).sort((a, b) => b.length - a.length)[0];
  return base ? prices[base] : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
