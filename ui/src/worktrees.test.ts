import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createContext, runInContext } from "node:vm";
import { buildSync } from "esbuild";
import ts from "typescript";
import type { ActivityUpdate } from "../../src/activity.ts";

function pending<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
const settle = () => new Promise<void>(done => setImmediate(done));
const code = buildSync({
  entryPoints: [fileURLToPath(new URL("./worktrees.ts", import.meta.url))],
  bundle: true, write: false, format: "iife", platform: "browser",
}).outputFiles[0].text;

function fixture() {
  class Element {
    value = "";
    className = "";
    dataset = {};
    text = "";
    children: Element[] = [];
    attrs = new Set<string>();
    listeners = new Map<string, (event: any) => void>();
    get textContent(): string { return this.text + this.children.map(child => child.textContent).join(""); }
    set textContent(value: string) { this.text = value; this.children = []; }
    append(...children: Element[]) { this.children.push(...children); }
    replaceChildren(...children: Element[]) { this.text = ""; this.children = children; }
    setAttribute(name: string) { this.attrs.add(name); }
    removeAttribute(name: string) { this.attrs.delete(name); }
    toggleAttribute(name: string, on: boolean) { if (on) this.attrs.add(name); else this.attrs.delete(name); }
    addEventListener(name: string, listener: (event: any) => void) { this.listeners.set(name, listener); }
    focus() {}
    select() {}
    scrollIntoView() {}
  }
  const nodes = new Map<string, Element>();
  const node = (id: string) => {
    if (!nodes.has(id)) nodes.set(id, new Element());
    return nodes.get(id)!;
  };
  const document = new Element();
  Object.assign(document, {
    getElementById: node,
    createElement: () => new Element(),
    createTextNode: (text: string) => { const el = new Element(); el.textContent = text; return el; },
  });
  const trees = ["one", "two"].map(name => ({ path: `/fixture/${name}`, repo: "repo", name, branch: name, dirty: 0, unpushed: 0, finished: true }));
  const requests: { path: string; resolve: (value: any) => void }[] = [];
  const notifications: ActivityUpdate[] = [];
  let opened = () => {};
  let closed = 0;
  const returnedToPalette: boolean[] = [];
  const remove = (path: string) => {
    const request = pending<any>();
    requests.push({ path, resolve: request.resolve });
    return request.promise;
  };
  runInContext(code, createContext({
    document, HTMLElement: Element, setInterval: () => 1, clearInterval() {}, MutationObserver: class { observe() {} },
    passe: {
      errors: { act() {}, action: () => Promise.resolve(undefined) },
      onTeardownStep() {},
      worktrees: {
        onOpen: (handler: () => void) => { opened = handler; },
        list: async () => trees, landed: async () => trees,
        report: (item: ActivityUpdate) => notifications.push(item),
        tearDown: remove, finish: remove, close: (back = true) => { closed++; returnedToPalette.push(back); },
      },
    },
  }));
  return {
    node, requests, notifications, returnedToPalette, closed: () => closed,
    open: async () => { opened(); await settle(); },
    press: (key: string, shiftKey = false) => document.listeners.get("keydown")!({ key, code: key === "d" ? "KeyD" : key, ctrlKey: key === "d", shiftKey, preventDefault() {} }),
    outside: () => node("scrim").listeners.get("mousedown")!({}),
  };
}

const single = fixture();
await single.open();
single.press("d");
assert.equal(single.requests.length, 0);
single.press("d");
assert.equal(single.closed(), 1);
assert.deepEqual(single.returnedToPalette, [false]);
assert.equal(single.requests.length, 1);
await single.open();
single.press("d");
assert.equal(single.requests.length, 1);
single.press("Escape");
assert.equal(single.closed(), 2);
single.outside();
assert.equal(single.closed(), 3);
single.requests[0].resolve({ ok: false, why: "fixture refusal" });
await settle();
assert.match(single.node("trouble").textContent, /fixture refusal/);
await single.open();
assert.equal(single.node("trouble").attrs.has("data-hidden"), false);
assert.match(single.node("trouble").textContent, /fixture refusal/);

const batch = fixture();
await batch.open();
batch.press("d", true);
assert.equal(batch.requests.length, 0);
batch.press("d", true);
assert.equal(batch.closed(), 1);
assert.equal(batch.requests.length, 1);
await batch.open();
batch.press("Escape");
assert.equal(batch.closed(), 2);
batch.requests[0].resolve({ ok: true });
await settle();
assert.equal(batch.requests.length, 2);
assert.equal(batch.requests[1].path, "/fixture/two");
batch.requests[1].resolve({ ok: true });
await settle();
assert.match(batch.node("trouble").textContent, /2 finished worktrees torn down/);
assert.equal(new Set(batch.notifications.map(item => item.id)).size, 1);
assert.equal(batch.notifications.at(-1)!.state, "success");
assert.match(batch.notifications[0].detail!, /1 of 2/);

const stopped = fixture();
await stopped.open();
stopped.press("d", true);
stopped.press("d", true);
await stopped.open();
stopped.press("d", true);
stopped.requests[0].resolve({ ok: true });
await settle();
assert.equal(stopped.requests.length, 1);
assert.match(stopped.node("trouble").textContent, /stopped early/);
assert.equal(stopped.notifications.at(-1)!.state, "attention");
console.log("ok worktree cleanup dismisses confirmation, survives close/reopen, prevents repeat submission and stops only on request");

const source = ts.createSourceFile("main.ts", readFileSync(new URL("../../src/main.ts", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
const functions: string[] = [];
function visit(node: ts.Node) {
  if (ts.isFunctionDeclaration(node) && ["backgroundCleanup", "post"].includes(node.name?.text ?? "")) functions.push(node.getText(source));
  ts.forEachChild(node, visit);
}
visit(source);
assert.equal(functions.length, 2);
const notices: ActivityUpdate[] = [];
let result = pending<any>();
let report = (_step: string) => {};
const work = (said: typeof report) => { report = said; return result.promise; };
const api = runInContext(ts.transpileModule(functions.join("\n") + "\n({backgroundCleanup})", {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
}).outputText, createContext({
  randomUUID: () => `cleanup-${notices.length}`,
  trackerView: { webContents: { send: (_channel: string, item: ActivityUpdate) => notices.push(item) } },
  activities: { hooks: () => [] },
  pluginActivityApi: { taskHome: "", post: (item: ActivityUpdate) => notices.push(item) },
}));
const running = api.backgroundCleanup("/fixture/one", () => {}, work);
report("removing the worktree");
assert.equal(notices.at(-1)!.target, "fixture / one");
assert.match(notices.at(-1)!.detail!, /removing the worktree/);
result.resolve({ ok: true });
assert.equal((await running).ok, true);
assert.match(notices.at(-1)!.detail!, /worktree is gone/);
assert.equal(new Set(notices.map(item => item.id)).size, 1);
assert.equal(notices.at(-1)!.state, "success");
result = pending<any>();
const failing = api.backgroundCleanup("/fixture/two", () => {}, work);
result.resolve({ ok: false, why: "fixture refusal" });
assert.equal((await failing).ok, false);
assert.equal(notices.at(-1)!.target, "fixture / two");
assert.match(notices.at(-1)!.detail!, /fixture refusal/);
assert.equal(notices.at(-1)!.state, "attention");
assert.equal(notices.at(-1)!.error, "worktree-cleanup:/fixture/two", "a cleanup failure carries an id that stays the same for that worktree");
await api.backgroundCleanup("/fixture/changed", () => {}, async () => ({ changed: {} }));
assert.match(notices.at(-1)!.detail!, /Nothing was removed/);
await api.backgroundCleanup("/fixture/error", () => {}, async () => { throw "fixture exception"; });
assert.equal(notices.at(-1)!.title, "Cleanup failed");
assert.match(notices.at(-1)!.detail!, /fixture exception/);
console.log("ok background cleanup reports progress, changed trees, failures and completion");
