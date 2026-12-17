import assert from "node:assert/strict";
import { usageMonitor, usageProviderIn, type UsageSection, type UsageProvider } from "./usage.ts";

let reads = 0, watches = 0, changes = 0, stops = 0;
let report!: (sections: UsageSection[]) => void;
const reports: UsageSection[][] = [];
const ctx = { relayHome: "", taskHome: "", piSessionsDir: "", models: () => [] };
const provider: UsageProvider = {
  async read() { reads++; return { text: "sample", hasValues: true }; },
  watch(_ctx, publish) { watches++; report = publish; return { modelsChanged: () => { changes++; }, dispose: () => { stops++; } }; },
};
const monitor = usageMonitor(ctx, sections => reports.push(sections));
const absent = usageProviderIn({ plugins: [], problems: [] });
monitor.use(absent);
monitor.modelsChanged();
assert.deepEqual([reads, watches, changes, stops], [0, 0, 0, 0]);
const plugin = { name: "example", dir: "", usage: provider };
const found = usageProviderIn({ plugins: [plugin], problems: [] });
assert.equal(found, provider);
assert.deepEqual(await found.read(ctx), { text: "sample", hasValues: true });
monitor.use(found);
monitor.use(found);
monitor.modelsChanged();
const full = [{ name: "Example", rows: [{ label: "Hour", pct: 104 }] }];
report(full);
assert.deepEqual(reports.at(-1), full);
monitor.use(absent);
report(full);
monitor.modelsChanged();
monitor.dispose();
assert.deepEqual(reports, [[], full, []]);
assert.deepEqual([reads, watches, changes, stops], [1, 1, 1, 1]);
assert.throws(() => usageProviderIn({ plugins: [plugin, { ...plugin, name: "second" }], problems: [] }), /More than one plugin provides usage/);
console.log("ok   only installed usage providers run, and removed providers cannot publish late results");
