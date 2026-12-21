import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "passe-prices-"));
process.env.RELAY_QUEUE_DIR = join(home, "relay", "queue");

const { parsePrices, priceOf, pricesFrom, pricesPlugin, pricesProblems, usePrices } = await import("./prices.ts");

let fails = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${name}`);
  fails++;
  console.log(`FAIL ${name}\n     got  ${g}\n     want ${w}`);
}

const opus = { input: 4, output: 20, cacheRead: 0.2, cacheWrite5m: 5, cacheWrite1h: 8 };
const dir = join(home, "usage");
mkdirSync(dir, { recursive: true });
const source = { plugin: "usage", dir, prices: { prices: (settings: unknown) => (settings as { prices?: Record<string, never> } | undefined)?.prices ?? {} } };

check("without a plugin there are no prices and no trouble", pricesFrom(undefined), { prices: {} });
check("a plugin with no plugin.json gives what it gives for no settings", pricesFrom(source), { prices: {} });
writeFileSync(join(dir, "plugin.json"), JSON.stringify({ prices: { "claude-opus-5-5": opus } }));
check("a plugin gives the prices from its plugin.json", pricesFrom(source), { prices: { "claude-opus-5-5": opus } });
writeFileSync(join(dir, "plugin.json"), JSON.stringify({ prices: { m: { input: -1 } } }));
check("bad prices give none, with the plugin named", (() => { const got = pricesFrom(source); return [got.prices, got.trouble?.startsWith("Plugin usage gave no prices:")]; })(), [{}, true]);
writeFileSync(join(dir, "plugin.json"), "{");
check("a broken plugin.json gives none, with its trouble", pricesFrom(source).trouble?.includes("plugin.json"), true);
check("a plugin that throws gives none", pricesFrom({ ...source, prices: { prices: () => { throw new Error("no"); } } }).trouble?.includes("no"), true);

check("with no provider nothing is checked", pricesProblems("{}", undefined), []);
check("settings with valid prices have no problems", pricesProblems(JSON.stringify({ prices: { m: opus } }), source), []);
check("settings with a missing price are a problem", pricesProblems('{"prices":{"m":{"input":1}}}', source).length, 1);
usePrices(source);
check("the provider is known by name", pricesPlugin(), "usage");
usePrices(undefined);
check("and forgotten", pricesPlugin(), undefined);

check("an unknown field is refused", (() => { try { parsePrices({ m: { ...opus, extra: 1 } }); return ""; } catch (e) { return String(e).includes("unknown field m.extra"); } })(), true);
check("an array is not prices", (() => { try { parsePrices([]); return "parsed"; } catch { return "refused"; } })(), "refused");

const prices = { "claude-opus-5-5": opus };
check("a model is priced by its own name", priceOf(prices, "claude-opus-5-5")?.input, 4);
check("or by the longest name it starts with", priceOf(prices, "claude-opus-5-5[1m]")?.input, 4);
check("an unknown model has no price", priceOf(prices, "gpt-6"), undefined);

rmSync(home, { recursive: true, force: true });
check("cleanup", existsSync(home), false);
console.log(fails === 0 ? "\nall ok" : `\n${fails} failed`);
process.exit(fails === 0 ? 0 : 1);
