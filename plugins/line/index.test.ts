import assert from "node:assert/strict";

import type { Line, Session } from "../../src/line.ts";
import { filtersOf, groupsOf, lineWith, navigationOf, senderOf, switchGroups } from "./index.ts";

const session = (sessionId: string, bucket: Session["bucket"], relay?: object) => ({ sessionId, bucket, ...(relay && { relay }) }) as Session;
const line = {
  sessions: [session("w", "working"), session("r", "needsYou", { document: "a.md" }), session("p", "needsYou"), session("i", "idle"), session("n", "noWindow")],
  expos: [session("e", "working")],
  scheduled: [{ key: "s1", wake: { at: 1 }, waitGroup: "scheduled" }, { key: "s2", wake: { command: "true", waitingOn: "x", everyMs: 1 }, waitGroup: "waiting" }, { key: "s3" }],
  waitGroups: [{ id: "scheduled", title: "scheduled" }, { id: "waiting", title: "waiting" }],
  parked: [{ key: "k1" }],
  gone: [{ sessionId: "g1" }],
  scannedAt: 0,
} as unknown as Line;

const groups = lineWith(() => ({})).groups(line);
assert.deepEqual(groups.map(group => group.id), ["relay", "working", "scheduled", "waiting", "parked", "promptUp", "idle", "expos", "noWindow", "lost"]);
assert.deepEqual(Object.fromEntries(groups.map(group => [group.id, group.rows.map(row => `${row.kind}:${row.id}`)])), {
  relay: ["session:r"], working: ["session:w"], scheduled: ["scheduled:s1"], waiting: ["scheduled:s2"], parked: ["parked:k1"],
  promptUp: ["session:p"], idle: ["session:i"], expos: ["expo:e"], noWindow: ["session:n"], lost: ["lost:g1"],
});
assert.equal(groups[0].leaveWhenEmpty, true);
assert.deepEqual(lineWith(() => ({ groups: ["idle", "working"] })).groups(line).map(group => group.title), ["idle", "working"]);
assert.deepEqual(groupsOf({ groups: ["busy", "idle"] }), ["idle"], "a name no group has is left out");
assert.throws(() => groupsOf({ groups: [3] }), /not one/);
assert.deepEqual(groupsOf({ groups: ["waiting", "idle"] }, ["waiting"]), ["waiting", "idle"]);
assert.deepEqual(groupsOf({ groups: ["waiting", "idle"] }), ["idle"], "a wait group shows only while a waiting plugin offers it");
assert.deepEqual(lineWith(() => ({ groups: ["relay", "scheduled", "idle"] })).groups({ ...line, waitGroups: undefined, scheduled: [] } as unknown as Line).map(group => group.id), ["relay", "idle"], "the shipped list still draws with waiting off");
assert.deepEqual(lineWith(() => ({})).groups({ ...line, waitGroups: undefined, scheduled: [] } as unknown as Line).map(group => group.id), ["relay", "working", "parked", "promptUp", "idle", "expos", "noWindow", "lost"]);
assert.equal(groups.find(group => group.id === "waiting")?.empty, "nothing waiting");
assert.throws(() => groupsOf({ groups: ["idle", "idle"] }), /distinct/);

assert.deepEqual(filtersOf({}), []);
assert.deepEqual(filtersOf({ filters: { group: "always", phase: "foldable", status: "inactive" } }), [
  { field: "group", label: "Group", foldable: false },
  { field: "workflow.phase", label: "Phase", foldable: true },
]);
assert.deepEqual(filtersOf({ filters: { model: "foldable", harness: "always", status: "always", workflow: "foldable" } }).map(f => f.field), ["model", "agent", "status", "workflow.name"]);
assert.throws(() => filtersOf({ filters: { phase: true } }), /phase must be/);
assert.throws(() => filtersOf({ filters: { typo: "always" } }), /Unknown Line filter/);

assert.equal(senderOf({}, { document: "a.md" }), undefined);
assert.deepEqual(senderOf({ sender: { group: "relay" } }, { sessionId: "s", document: "a.md" }), { label: "showing a.md", inlineGroup: "relay" });
assert.deepEqual(senderOf({ sender: {} }, { card: "done", task: "/x/tasks/t1/" }), { label: "showing the done card from t1" });

assert.equal(navigationOf({}), undefined);
const nav = navigationOf({ navigation: { focus: "f" } })!;
assert.equal(nav.chord({ type: "keyDown", key: "f", meta: true }, true), true);
assert.equal(nav.chord({ type: "keyDown", key: "f", control: true, shift: true }, false), true);
assert.equal(nav.chord({ type: "keyDown", key: "g", meta: true }, true), false);
const state = { groups: [{ id: "working", title: "working", count: 1, active: true }, { id: "idle", title: "idle", count: 0, active: false }], rows: [{ key: "a", ended: false }] };
assert.deepEqual(nav.keys(state), { groups: { working: "w", idle: "i" }, rows: { a: "1" } });
assert.deepEqual(nav.onKey({ key: "i", shift: false }, state), { kind: "group", id: "idle" });
assert.deepEqual(nav.onKey({ key: "1", shift: false }, state), { kind: "row", key: "a" });
assert.deepEqual(nav.onKey({ key: "z", shift: false }, state), { kind: "none" });
assert.throws(() => navigationOf({ navigation: { focus: "F" } }), /one lowercase letter/);

assert.equal(lineWith(() => ({})).switcher!(), undefined);
const catalog = { models: [{ id: "opus" }, { id: "astra" }, { id: "neon" }], aliases: ["fast"] };
assert.deepEqual(switchGroups(catalog, { switchTo: { families: { Claude: ["opus", "fable"], GPT: ["astra"] } } }), [
  { label: "Claude", models: ["opus"] }, { label: "GPT", models: ["astra"] },
  { label: "Other models", models: ["neon"] }, { label: "Aliases", aliases: ["fast"] },
]);
assert.throws(() => switchGroups(catalog, { switchTo: { families: { Aliases: [] } } }), /Invalid family name/);
