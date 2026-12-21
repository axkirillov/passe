import assert from "node:assert/strict";
import { startOf, within } from "../plugins/done-tab/panel.ts";
import { doneHistoryOf, doneItems } from "./done.ts";
import { doneHistoryIn, type Plugins } from "./plugins.ts";

const now = new Date(2026, 9, 29, 15, 30);
const older = { id: "1", name: "older", doneAt: new Date(2026, 9, 28, 9).getTime() };
const newer = { id: "2", name: "newer", doneAt: new Date(2026, 9, 29, 10).getTime() };
const history = { list: () => [newer, older], record: () => {} };
const loaded: Plugins = { plugins: [], problems: [] };
assert.equal(doneHistoryOf(undefined), undefined);
assert.equal(typeof doneHistoryOf({ list: true }), "string");
assert.equal(typeof doneHistoryOf({ ...history, directory: false }), "string");
assert.deepEqual(doneItems(doneHistoryIn(loaded), "unused"), []);
loaded.plugins.push({ name: "one", dir: "one", doneHistory: history });
const items = doneItems(doneHistoryIn(loaded), "unused");
assert.deepEqual(items, [newer, older]);
assert.deepEqual(doneItems({ ...history, list: () => [{ ...newer, link: { label: "file", url: "file:///private" } }] }, "unused"), [newer]);
loaded.plugins.push({ name: "two", dir: "two", doneHistory: history });
assert.equal(doneHistoryIn(loaded), undefined);
assert.deepEqual(doneItems({ ...history, list: () => { throw Error("unavailable"); } }, "unused"), []);

assert.equal(startOf("today", now), new Date(2026, 9, 29).getTime());
assert.equal(startOf("yesterday", now), new Date(2026, 9, 28).getTime());
assert.equal(startOf("last 7 days", now), new Date(2026, 9, 23).getTime());
assert.equal(startOf("last 30 days", now), new Date(2026, 8, 30).getTime());
assert.deepEqual(within(items, "today", now), [newer]);
assert.deepEqual(within(items, "yesterday", now), [older]);
assert.deepEqual(within(items, "last 7 days", now), items);
assert.deepEqual(within(items, "all", new Date(2030, 0, 1)), items);
for (const at of [new Date(2026, 0, 1), new Date(2026, 2, 30), new Date(2026, 9, 26)]) {
  const from = new Date(at.getFullYear(), at.getMonth(), at.getDate() - 1).getTime();
  const until = at.getTime();
  const edges = [from - 1, from, until - 1, until, until + 1].map(doneAt => ({ ...older, doneAt }));
  assert.deepEqual(within(edges, "yesterday", at).map(i => i.doneAt), [from, until - 1]);
}
