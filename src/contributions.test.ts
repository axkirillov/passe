import assert from "node:assert/strict";
import { lineWith } from "../plugins/line/index.ts";
import { lineIn, loadSelected } from "./plugins.ts";
import type { LineView, PendingStart, PluginWaiting, WaitingApi, WakeCondition } from "./plugin-api.ts";
import { extendWaiting } from "./wake-conditions.ts";

const view: LineView = { sessions: [{ sessionId: "a", bucket: "needsYou" }], parked: [], scheduled: [], gone: [] };
const host = { name: "line", dir: "", line: lineWith(() => ({ sender: {} })) };
const extra = {
  groups: () => [{ id: "review", title: "Review", empty: "Empty", rows: [{ kind: "session" as const, id: "a" }] }],
  sender: () => ({ label: "Reviewing" }),
};
const condition: WakeCondition = {
  matches: value => value === "approved" || value === "cancelled" || value === "open",
  status: record => record.wake === "cancelled" ? "cancel" : record.wake === "open" ? "waiting" : "ready",
  immediate: true,
  row: () => "waiting for a review",
  why: () => "approved",
  message: () => "The review passed.",
};
const folders = [{ name: "reviews", dir: new URL("../plugins/line", import.meta.url).pathname }];
const loaded = await loadSelected({ folders, problems: [] }, async () => ({ lineContribution: extra, wakeCondition: condition }));
assert.deepEqual(loaded.problems, []);
assert.equal(loaded.plugins[0].wakeCondition, condition);
assert.equal(lineIn(loaded), undefined);
const combined = lineIn({ plugins: [host, ...loaded.plugins], problems: [] })!.line;
assert.equal(combined.groups(view)[0].id, "review");
assert.deepEqual(combined.groups(view).find(g => g.id === "promptUp")?.rows, []);
assert.equal(combined.sender?.({})?.label, "Reviewing");
assert.equal(host.line.groups(view).find(g => g.id === "promptUp")?.rows.length, 1);
const invalid = await loadSelected({ folders, problems: [] }, async () => ({ wakeCondition: {} }));
assert.match(invalid.problems.join(" "), /wakeCondition/);

const record = (key: string): PendingStart => ({ key, sessionId: key, agent: "test", worktree: "", cwd: "", wake: key });
const cleared: string[] = [];
const stamped: string[] = [];
const api = {
  pending: {
    waiting: () => ["approved", "cancelled", "open", "clock"].map(record),
    checked: (key: string, at: number, ready: boolean) => {
      stamped.push(key);
      return { ...record(key), readyAt: ready ? at : undefined };
    },
    clearWake: (key: string) => { cleared.push(key); },
  },
} as unknown as WaitingApi;
const base = {
  check: async ({ records }: { records: PendingStart[] }) => {
    assert.deepEqual(records, [record("clock")]);
    return [];
  },
  wakeDetail: () => ({ handoff: "resume here" }),
} as unknown as PluginWaiting;
const wait = extendWaiting(base, api, [condition]);
const approved = record("approved");
assert.deepEqual(await wait.check({ now: 22 }), [{ ...approved, readyAt: 22 }]);
assert.deepEqual(cleared, ["cancelled"]);
assert.deepEqual(stamped, ["approved"], "a condition that is still open does not rewrite its record on every check");
assert.equal(wait.rowText(approved), "waiting for a review");
assert.equal(wait.startsAtOnce(approved), true);
assert.equal(wait.wokenBecause(approved), "The review passed.");
assert.deepEqual(wait.wakeDetail(approved), { why: "approved", handoff: "resume here" });
