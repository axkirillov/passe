import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "passe-prices-"));
process.env.RELAY_QUEUE_DIR = join(home, "relay", "queue");

const { defaultPrices, loadPrices, parsePrices, priceOf, pricesFile, pricesProblems, sowPrices } = await import("./prices.ts");

let fails = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${name}`);
  fails++;
  console.log(`FAIL ${name}\n     got  ${g}\n     want ${w}`);
}

check("the prices file is ~/.task/prices.json", pricesFile(), join(home, "relay", "task", "prices.json"));
check("with no file, the default prices hold", loadPrices(), defaultPrices);
check("opus writes its cache at 1.25x input for 5 minutes and 2x for an hour", defaultPrices["claude-opus-5-5"], { input: 4, output: 20, cacheRead: 0.2, cacheWrite5m: 5, cacheWrite1h: 8 });

sowPrices();
check("sowing writes the defaults", JSON.parse(readFileSync(pricesFile(), "utf8")), defaultPrices);
writeFileSync(pricesFile(), JSON.stringify({ "claude-x": { input: 1, output: 2, cacheRead: 0.1, cacheWrite5m: 1.25, cacheWrite1h: 2 } }));
sowPrices();
check("sowing leaves an edited file alone", Object.keys(loadPrices()), ["claude-x"]);

check("a valid file has no problems", pricesProblems(JSON.stringify(defaultPrices)), []);
check("a missing price is a problem", pricesProblems('{"m":{"input":1}}').length, 1);
check("an unknown field is a problem", pricesProblems('{"m":{"input":1,"output":1,"cacheRead":1,"cacheWrite5m":1,"cacheWrite1h":1,"extra":1}}')[0]?.text.includes("unknown field m.extra"), true);
check("a negative price is a problem", pricesProblems('{"m":{"input":-1,"output":1,"cacheRead":1,"cacheWrite5m":1,"cacheWrite1h":1}}').length, 1);
check("an array is not prices", (() => { try { parsePrices([]); return "parsed"; } catch { return "refused"; } })(), "refused");

check("a model is priced by its own name", priceOf(defaultPrices, "claude-opus-5-5")?.input, 4);
check("or by the longest name it starts with", priceOf(defaultPrices, "claude-opus-5-5[1m]")?.input, 4);
check("an unknown model has no price", priceOf(defaultPrices, "gpt-6"), undefined);

writeFileSync(pricesFile(), "{");
check("a broken file throws with its path", (() => { try { loadPrices(); return ""; } catch (e) { return String(e).includes("prices.json"); } })(), true);

rmSync(home, { recursive: true, force: true });
check("cleanup", existsSync(home), false);
console.log(fails === 0 ? "\nall ok" : `\n${fails} failed`);
process.exit(fails === 0 ? 0 : 1);
