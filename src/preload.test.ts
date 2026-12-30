import { fixtureProfiles } from "./fixture-profiles.ts";
import "./fixture-catalog.ts";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { buildSync } from "esbuild";
import { catalog, models, defaultPick, type ModelPick } from "./models.ts";
import type { ActivityUpdate } from "./activity.ts";

const handlers = new Map<string, (event: unknown, value: unknown) => void>();
const calls: unknown[][] = [];
let bridge: {
  modelCatalog: unknown;
  notify(words: string, bad?: boolean, quiet?: boolean): void;
  onActivity(handler: (item: ActivityUpdate) => void): void;
  inbox: { refresh(): Promise<void> };
  lineNav: { keys(state: unknown): unknown; press(event: unknown, state: unknown): unknown };
  worktrees: { report(item: ActivityUpdate): void };
  unpark(key: string, choice: ModelPick): Promise<unknown>;
  task: { onOpen(fn: (value: unknown) => void): void; start(text: string, choice: ModelPick, workflow: string | null, fromInbox?: string | null): unknown };
};
const compiled = buildSync({ entryPoints: [new URL("./preload.ts", import.meta.url).pathname], bundle: true, platform: "node", format: "cjs", external: ["electron"], write: false });
let supplied: unknown = catalog();
const syncCalls: unknown[][] = [];
const sandbox = {
  require: (name: string) => {
    assert.equal(name, "electron");
    return {
      contextBridge: { exposeInMainWorld: (key: string, value: typeof bridge) => { assert.equal(key, "passe"); bridge = value; } },
      ipcRenderer: {
        sendSync: (channel: string, ...args: unknown[]) => {
          if (channel === "models:get") return supplied;
          syncCalls.push([channel, ...args]);
          if (channel === "line:navKeys") return { groups: { working: "w" }, rows: { "session:s1": "1" } };
          if (channel === "line:navPress") return { kind: "group", id: "working" };
          throw new Error(`unexpected sync channel: ${channel}`);
        },
        on: (event: string, fn: (event: unknown, value: unknown) => void) => handlers.set(event, fn),
        invoke: (...args: unknown[]) => { calls.push(args); return Promise.resolve({ ok: true }); },
        send: (...args: unknown[]) => { calls.push(args); },
      },
    };
  },
};
runInNewContext(compiled.outputFiles[0].text, sandbox);
let notification: ActivityUpdate | undefined;
const update: ActivityUpdate = { id: "batch-one", state: "running", title: "Cleaning up worktrees", detail: "2 of 5" };
bridge!.onActivity(item => { notification = item; });
handlers.get("line:activity")!(null, update);
assert.deepEqual(notification, update);
bridge!.notify("Done");
assert.deepEqual(calls.at(-1), ["activity:say", "Done", false, false]);
bridge!.notify("Archived", false, true);
assert.deepEqual(calls.at(-1), ["activity:say", "Archived", false, true]);
bridge!.notify("Failed", true);
assert.deepEqual(calls.at(-1), ["activity:say", "Failed", true, false]);
const navState = { groups: [{ id: "working", title: "working", count: 1, active: true }], rows: [{ key: "session:s1", ended: false }] };
assert.deepEqual(JSON.parse(JSON.stringify(bridge!.lineNav.keys(navState))), { groups: { working: "w" }, rows: { "session:s1": "1" } });
assert.deepEqual(JSON.parse(JSON.stringify(bridge!.lineNav.press({ key: "w", shift: false }, navState))), { kind: "group", id: "working" });
assert.deepEqual(JSON.parse(JSON.stringify(syncCalls)), [
  ["line:navKeys", navState],
  ["line:navPress", { key: "w", shift: false }, navState],
]);
bridge!.worktrees.report(update);
assert.deepEqual(calls.at(-1), ["worktrees:activity", update]);
await bridge!.inbox.refresh();
assert.deepEqual(calls.at(-1), ["inbox:refresh"]);
let opened: unknown;
bridge!.task.onOpen(value => { opened = JSON.parse(JSON.stringify(value)); });
const workflows = [{ name: "default", phases: [] }];
for (const model of models) {
  for (const effort of model.efforts) {
    const choice = { model: model.id, effort };
    handlers.get("composer:open")!(null, { choice, workflows, catalog: catalog() });
    assert.deepEqual(opened, { choice, workflows, catalog: JSON.parse(JSON.stringify(catalog())), trouble: null, inbox: null, keys: {}, mac: false });
    await bridge!.task.start("task", choice, null);
    assert.deepEqual(calls.at(-1), ["composer:start", "task", choice, null, null]);
  }
}
const items = [{ id: "20261028-120000-aaaaaaaa", text: "look at the feed", addedAt: 1 }];
handlers.get("composer:open")!(null, { choice: defaultPick("opus"), workflows, catalog: catalog(), inbox: { items, focus: items[0]!.id } });
assert.deepEqual((opened as { inbox: unknown }).inbox, { items, focus: items[0]!.id });
handlers.get("composer:open")!(null, { choice: defaultPick("opus"), workflows, catalog: catalog(), keys: { start: ["Cmd+Enter"] }, mac: true });
assert.deepEqual((opened as { keys: unknown }).keys, { start: ["Cmd+Enter"] });
assert.equal((opened as { mac: unknown }).mac, true);
await bridge!.task.start("look at the feed", defaultPick("opus"), null, items[0]!.id);
assert.deepEqual(calls.at(-1), ["composer:start", "look at the feed", defaultPick("opus"), null, items[0]!.id]);
handlers.get("composer:open")!(null, { choice: defaultPick("opus"), workflows, catalog: catalog(), vm: true });
assert.equal("vm" in (opened as object), false, "the composer view no longer learns of a VM");
handlers.get("composer:open")!(null, { choice: { model: "fable", effort: "low" }, workflows: "not a list", catalog: catalog() });
assert.deepEqual(opened, { choice: defaultPick("opus"), workflows: [], catalog: JSON.parse(JSON.stringify(catalog())), trouble: null, inbox: null, keys: {}, mac: false });
const loaded = catalog();
handlers.get("composer:open")!(null, { choice: null, workflows, catalog: null, trouble: "There is no ~/.passe/models.json." });
assert.deepEqual(opened, { choice: null, workflows, catalog: null, trouble: "There is no ~/.passe/models.json.", inbox: null, keys: {}, mac: false });
handlers.get("composer:open")!(null, { choice: null, workflows, catalog: loaded, trouble: null });
await bridge!.unpark("parked-one", { model: "sol", effort: "max" });
assert.deepEqual(JSON.parse(JSON.stringify(calls.at(-1))), ["parked:unpark", "parked-one", { model: "sol", effort: "max" }]);
await bridge!.unpark("parked-one", { model: "later", effort: "high" } as unknown as ModelPick);
assert.deepEqual(JSON.parse(JSON.stringify(calls.at(-1))), ["parked:unpark", "parked-one", { model: "later", effort: "high" }], "the preload leaves checking a wake pick to main");
const tasksBridge = (bridge! as unknown as { tasks: { restore(key: string, choice: unknown): Promise<unknown>; reopen(id: string, choice: unknown): Promise<unknown> } }).tasks;
await tasksBridge.restore("archived-one", { model: "later", effort: "high" });
assert.deepEqual(JSON.parse(JSON.stringify(calls.at(-1))), ["tasks:restore", "archived-one", { model: "later", effort: "high" }], "the preload leaves checking a restore pick to main");
await tasksBridge.reopen("a-task", { model: "later", effort: "high" });
assert.deepEqual(JSON.parse(JSON.stringify(calls.at(-1))), ["tasks:reopen", "a-task", { model: "later", effort: "high" }], "the preload leaves checking a reopen pick to main");

supplied = { models: [
  { id: "verse", label: "Verse", agent: "claude", spec: "claude-verse-6", efforts: ["low"] },
  { id: "swift", label: "Swift", agent: "pi", spec: "another/swift-3", efforts: ["off"] },
], profiles: fixtureProfiles, defaults: { claude: "verse", pi: "swift" } };
runInNewContext(compiled.outputFiles[0].text, sandbox);
assert.deepEqual(JSON.parse(JSON.stringify(bridge!.modelCatalog)), supplied);
bridge!.task.onOpen(value => { opened = JSON.parse(JSON.stringify(value)); });
handlers.get("composer:open")!(null, { choice: { model: "verse", effort: "low" }, workflows: [], catalog: supplied });
assert.deepEqual(opened, { choice: { model: "verse", effort: "low" }, workflows: [], catalog: supplied, trouble: null, inbox: null, keys: {}, mac: false });
handlers.get("composer:open")!(null, { choice: { model: "opus", effort: "high" }, workflows: [], catalog: supplied, trouble: null });
assert.deepEqual(opened, { choice: { model: "verse", effort: "low" }, workflows: [], catalog: supplied, trouble: null, inbox: null, keys: {}, mac: false });

const edited = { models: [
  { id: "verse", label: "Verse", agent: "claude", spec: "claude-verse-6", efforts: ["medium", "low"] },
  { id: "swift", label: "Swift", agent: "pi", spec: "another/swift-3", efforts: ["off"] },
], profiles: fixtureProfiles, defaults: { claude: "verse", pi: "swift" } };
handlers.get("composer:open")!(null, { choice: { model: "verse", effort: "medium" }, workflows: [], catalog: edited, trouble: null });
assert.deepEqual(opened, { choice: { model: "verse", effort: "medium" }, workflows: [], catalog: edited, trouble: null, inbox: null, keys: {}, mac: false });
let tasksWith: unknown;
(bridge! as unknown as { logs: { onOpen(fn: (value: unknown) => void): void } }).logs.onOpen(value => { tasksWith = JSON.parse(JSON.stringify(value)); });
handlers.get("logs:open")!(null, { task: "a-task", catalog: supplied, trouble: null });
assert.deepEqual(tasksWith, { task: "a-task", catalog: supplied, mode: "tasks" });
handlers.get("composer:open")!(null, { choice: { model: "verse", effort: "medium" }, workflows: [], catalog: supplied, trouble: null });
assert.deepEqual(opened, { choice: { model: "verse", effort: "low" }, workflows: [], catalog: supplied, trouble: null, inbox: null, keys: {}, mac: false });
console.log("ok   the real preload shares main's configured catalog, takes a fresh one on every open, and passes model picks through to main");

const waitingCode = buildSync({ entryPoints: [new URL("./waiting-preload.ts", import.meta.url).pathname], bundle: true, platform: "node", format: "cjs", external: ["electron"], write: false });
runInNewContext(waitingCode.outputFiles[0].text, sandbox);
assert.deepEqual(Object.keys(bridge!).sort(), ["actions", "errors"]);
const { actions } = bridge! as unknown as { actions: import("./plugin-api.ts").WaitingCardApi };
actions.onOpen(() => {});
actions.onReady(() => {});
assert.ok(handlers.has("actions:open") && handlers.has("actions:ready"));
await actions.run("session", "schedule", "CI passes");
await actions.park("worktree", "pi", "session");
actions.close();
assert.deepEqual(calls.slice(-3), [["actions:run", "session", "schedule", "CI passes"], ["scheduled:park", "worktree", "pi", "session"], ["actions:close"]]);
console.log("ok   the waiting card has its own bridge for steps, wake decisions and reporting errors");
