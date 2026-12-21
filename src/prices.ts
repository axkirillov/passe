import { readFileSync } from "node:fs";
import { join } from "node:path";

import { tilde } from "./about.ts";
import type { PluginPrices } from "./plugin-api.ts";

export type Price = { input: number; output: number; cacheRead: number; cacheWrite5m: number; cacheWrite1h: number };
export type Prices = Record<string, Price>;
export type PricesSource = { plugin: string; dir: string; prices: PluginPrices };
export type LoadedPrices = { prices: Prices; trouble?: string };

const fields = ["input", "output", "cacheRead", "cacheWrite5m", "cacheWrite1h"] as const;

let current: PricesSource | undefined;

export function usePrices(source: PricesSource | undefined): void {
  current = source;
}

export function pricesPlugin(): string | undefined {
  return current?.plugin;
}

export function pricesFrom(source: PricesSource | undefined): LoadedPrices {
  if (!source) return { prices: {} };
  const file = join(source.dir, "plugin.json");
  try {
    return { prices: pricedBy(source, settingsIn(file)) };
  } catch (e) {
    return { prices: {}, trouble: `Plugin ${source.plugin} gave no prices: ${e instanceof Error ? e.message : String(e)} Costs are not shown.` };
  }
}

export function pricesProblems(body: string, source = current): { text: string }[] {
  if (!source) return [];
  try {
    pricedBy(source, JSON.parse(body));
    return [];
  } catch (e) {
    return [{ text: `These settings give no valid prices: ${e instanceof Error ? e.message : String(e)}` }];
  }
}

function pricedBy(source: PricesSource, settings: unknown): Prices {
  return parsePrices(source.prices.prices(settings));
}

function settingsIn(file: string): unknown {
  let text: string;
  try { text = readFileSync(file, "utf8"); }
  catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw e;
  }
  try { return JSON.parse(text); }
  catch (e) { throw new Error(`${tilde(file)}: ${e instanceof Error ? e.message : String(e)}`); }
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

export function priceOf(prices: Prices, model: string): Price | undefined {
  if (prices[model]) return prices[model];
  const base = Object.keys(prices).filter(name => model.startsWith(name)).sort((a, b) => b.length - a.length)[0];
  return base ? prices[base] : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
