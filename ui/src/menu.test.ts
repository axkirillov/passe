import { browserCatalog as fixtureCatalog } from "../../src/fixture-catalog.ts";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createContext, runInContext } from "node:vm";
import { buildSync } from "esbuild";
import ts from "typescript";
import { askKey } from "../../src/ask.ts";
import { closesLog } from "../../src/close.ts";
import { commandOfChord, type Command } from "../../src/commands.ts";
import type { LineParked as Parked, RowMenuItem as Item } from "../../src/plugin-api.ts";
import { rowActionsWith } from "../../plugins/row-actions/index.ts";
import { switcherRowItems as rowItems } from "../../src/fixture-line-switcher.ts";
import type { Session } from "../../src/line.ts";

function session(id = "a"): Session {
  return {
    agent: "pi", pid: 1, sessionId: id, cwd: `/fixture/${id}`, name: id, repo: "passe", worktree: `task-${id}`,
    steps: [], status: "idle", first: true,
    tooFull: false, bucket: "idle", detail: "fixture", pr: { number: 123, url: "https://example.test/123" },
  };
}
function pending<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const code = buildSync({
  entryPoints: [fileURLToPath(new URL("../../plugins/line/menu.ts", import.meta.url))], bundle: true, write: false,
  format: "iife", globalName: "LineMenus", platform: "browser",
}).outputFiles[0].text;
const page = readFileSync(new URL("../line.html", import.meta.url), "utf8")
  .replace("</head>", `<style>${readFileSync(new URL("../../plugins/line/panel.css", import.meta.url), "utf8")}</style></head>`);
const sheet = readFileSync(new URL("../design.css", import.meta.url), "utf8");
const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

function fixture() {
  let active: Element | undefined;
  const size = { clientWidth: 380, clientHeight: 500 };
  const nodes: Element[] = [];
  class Element {
    tag: string;
    id = "";
    title = "";
    type = "";
    className = "";
    tabIndex = -1;
    scrollTop = 0;
    value = "";
    placeholder = "";
    maxLength = 0;
    parent: Element | null = null;
    children: Element[] = [];
    attrs = new Map<string, string>();
    style: Record<string, string> = {};
    dataset: Record<string, string> = {};
    listeners = new Map<string, ((event: any) => void)[]>();
    text = "";
    classList = { add: (name: string) => { this.className = `${this.className} ${name}`.trim(); } };
    constructor(tag = "div") { this.tag = tag; nodes.push(this); }
    get textContent(): string { return this.text + this.children.map(node => node.textContent).join(""); }
    set textContent(text: string) { this.text = text; this.replaceChildren(); }
    get offsetWidth() { return Math.min(260, size.clientWidth - 16); }
    get offsetHeight() { return Math.min(340, size.clientHeight - 16); }
    append(...children: (Element | string)[]) {
      for (const one of children) {
        const child = typeof one === "string" ? Object.assign(new Element("#text"), { text: one }) : one;
        child.parent = this;
        this.children.push(child);
      }
    }
    replaceChildren(...children: Element[]) { this.children.forEach(child => child.parent = null); this.children = []; this.append(...children); }
    setAttribute(name: string, value: string) { this.attrs.set(name, value); }
    getAttribute(name: string) { return this.attrs.get(name) ?? null; }
    hasAttribute(name: string) { return this.attrs.has(name); }
    removeAttribute(name: string) { this.attrs.delete(name); }
    toggleAttribute(name: string, on: boolean) { if (on) this.attrs.set(name, ""); else this.attrs.delete(name); }
    contains(node: Element): boolean { return this === node || this.children.some(child => child.contains(node)); }
    closest(): Element | undefined { return this.dataset.session ? this : this.parent?.closest(); }
    addEventListener(name: string, listener: (event: any) => void) { this.listeners.set(name, [...this.listeners.get(name) ?? [], listener]); }
    dispatch(name: string, event: any = {}) { for (const listener of this.listeners.get(name) ?? []) listener({ target: this, preventDefault() {}, stopPropagation() {}, ...event }); }
    click() { this.dispatch("click"); }
    focus() { active = this; }
    select() {}
    scrollIntoView() {}
    all(predicate: (node: Element) => boolean): Element[] { return [this, ...this.children.flatMap(child => child.all(predicate))].filter(predicate); }
    html(): string {
      const attrs = new Map(this.attrs);
      if (this.id) attrs.set("id", this.id);
      if (this.className) attrs.set("class", this.className);
      if (this.title) attrs.set("title", this.title);
      if (this.type) attrs.set("type", this.type);
      if (this.value) attrs.set("value", this.value);
      if (this.placeholder) attrs.set("placeholder", this.placeholder);
      attrs.set("style", Object.entries(this.style).map(([key, value]) => `${key}:${value}`).join(";"));
      return `<${this.tag}${[...attrs].map(([key, value]) => ` ${key}="${escape(value)}"`).join("")}>${escape(this.text)}${this.children.map(child => child.html()).join("")}</${this.tag}>`;
    }
  }
  const body = new Element("body");
  const document = new Element("document");
  const window = new Element("window");
  let under: Element | undefined;
  Object.assign(document, { body, documentElement: size, createElement: (tag: string) => new Element(tag), elementFromPoint: () => under });
  const requests: ReturnType<typeof pending<Item[]>>[] = [];
  const actions: unknown[][] = [];
  const unparks: unknown[][] = [];
  const forgotten: string[] = [];
  const archived: string[] = [];
  const renames: unknown[][] = [];
  let renamed: unknown = { ok: true, named: "the flaky test hunt" };
  let failRename = false;
  const notices: unknown[][] = [];
  let closed = 0;
  const copied: string[] = [];
  let externalClose = () => {};
  let result: unknown = { ok: true, note: "done" };
  let failAction = false;
  const targets = [session("a"), session("b")];
  const opened: [string, string][] = [];
  const parked: Parked = { key: "parked-a", cwd: "/fixture/parked", mode: "park", agent: "claude", worktree: "parked-task", repo: "passe", sessionId: "old", pid: 2, askedAt: 1, parkedAt: 2 };
  const withPr: Parked = { ...parked, key: "parked-pr", model: "claude-fable-5-2", effort: "xhigh", pr: { number: 3586, url: "https://example.test/pull/3586" }, ticket: { key: "PROJ-6378", url: "https://example.atlassian.net/browse/PROJ-6378" } };
  const passe = {
    modelCatalog: fixtureCatalog,
    models: () => fixtureCatalog,
    onMenuClose: (callback: () => void) => { externalClose = callback; return () => {}; },
    menu: () => { const request = pending<Item[]>(); requests.push(request); return request.promise; },
    menuClosed: () => { closed++; },
    copy: (text: string) => copied.push(text),
    act: async (...args: unknown[]) => { actions.push(args); if (failAction) throw Error("fixture failure"); return result; },
    unpark: async (...args: unknown[]) => { unparks.push(args); return result; },
    wakeScheduled: async (...args: unknown[]) => { actions.push(["wakeScheduled", ...args]); return result; },
    parkScheduled: async (...args: unknown[]) => { actions.push(["parkScheduled", ...args]); return result; },
    forgetParked: (key: string) => forgotten.push(key),
    archiveParked: async (key: string) => { archived.push(key); return { ...result as object, quiet: true }; },
    parkedTask: async (key: string) => { opened.push(["task", key]); return result; },
    parkedLog: async (key: string) => { opened.push(["log", key]); return result; },
    parkedMenu: async (key: string) => rowActions.parked(key === parked.key ? parked : withPr),
    openUrl: (url: string) => { opened.push(["url", url]); },
    rename: async (...args: unknown[]) => { renames.push(args); if (failRename) throw Error("fixture failure"); return renamed; },
  };
  const context = createContext({ document, window, setInterval, clearInterval, passe });
  const exports = runInContext(code + "; LineMenus", context);
  const menu = exports.createLineMenu(
    (id: string) => targets.find(target => target.sessionId === id),
    (key: string) => key === parked.key ? parked : key === withPr.key ? withPr : undefined,
    (...args: unknown[]) => notices.push(args),
    passe,
  ) as {
    open(id: string, point: { x: number; y: number }): Promise<void>;
    openParked(key: string, point: { x: number; y: number }): Promise<void>;
    close(): void;
  };
  const panel = nodes.find(node => node.id === "menu")!;
  const scrim = nodes.find(node => node.id === "scrim")!;
  const buttons = () => panel.all(node => node.tag === "button");
  const plain = (node: Element | undefined) => node && node.text + node.children.filter(child => child.className !== "menu-key").map(child => child.textContent).join("");
  const named = (label: string) => {
    const node = buttons().find(button => button.children.slice(0, 2).some(child => plain(child) === label));
    assert.ok(node, `button exists: ${label}`);
    return node;
  };
  return {
    menu, panel, scrim, body, window, size, requests, actions, parked, unparks, forgotten, archived, opened, renames, notices, targets, buttons, named, plain,
    field: () => panel.all(node => node.tag === "input" || node.tag === "textarea")[0],
    closed: () => closed,
    copied,
    active: () => active,
    onButton: () => plain(active?.children[1]),
    externalClose: () => externalClose(),
    press: (key: string, extra = {}) => document.dispatch("keydown", { key, code: key.length === 1 ? `Key${key.toUpperCase()}` : key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, repeat: false, ...extra }),
    resolve: async (id = "a", items = rowItems(targets.find(target => target.sessionId === id)!)) => {
      const opening = menu.open(id, { x: 379, y: 499 });
      requests.at(-1)!.resolve(items);
      await opening;
    },
    setResult: (value: unknown, fail = false) => { result = value; failAction = fail; },
    setRenamed: (value: unknown, fail = false) => { renamed = value; failRename = fail; },
    setUnder: (id: string) => { under = new Element(); under.dataset.session = id; },
  };
}
const rowActions = rowActionsWith(() => ({}));
const settle = () => new Promise<void>(resolve => setImmediate(resolve));

let f = fixture();
await f.resolve();
assert.match(f.panel.textContent, /Task apasse · pi · idle/);
assert.equal(f.panel.getAttribute("role"), "menu");
assert.equal(f.onButton(), "Open");
assert.ok(f.buttons().every(button => button.children.length === 3));
assert.equal(f.named("Switch to").getAttribute("aria-haspopup"), "menu");
assert.equal(f.named("Switch to").getAttribute("role"), "menuitem");
f.press("ArrowUp");
assert.equal(f.onButton(), "More");
f.press("ArrowDown");
assert.equal(f.onButton(), "Open");
f.press("End");
assert.equal(f.onButton(), "More");
assert.equal(f.named("More").getAttribute("aria-haspopup"), "menu");
assert.equal(f.named("Close").getAttribute("aria-haspopup"), null);
f.press("m");
assert.equal(f.named("Requests first").getAttribute("aria-checked"), "true");
f.press("Escape");
assert.equal(f.onButton(), "More");
f.named("Switch to").dispatch("focus");
assert.equal(f.onButton(), "Switch to");
f.press("s");
f.press("g");
assert.equal(f.named("Astra").getAttribute("aria-haspopup"), "menu");
f.press("Escape");
assert.equal(f.onButton(), "GPT");
f.press("Escape");
f.named("Close").dispatch("pointermove");
assert.ok(f.buttons().some(button => f.plain(button.children[1]) === "Open"));
console.log("ok   aligned semantic items, hover selection and keyboard navigation");

f = fixture();
await f.resolve();
f.press("o");
assert.equal(f.named("Log").children[1].textContent, "lLog");
assert.equal(f.named("Log").getAttribute("aria-keyshortcuts"), "L");
f.press("l", { metaKey: true });
assert.ok(!f.scrim.hasAttribute("data-hidden"));
f.press("L", { shiftKey: true });
await settle();
assert.deepEqual(f.actions.map(action => action.slice(0, 2)), [["a", "log"]]);
assert.ok(f.scrim.hasAttribute("data-hidden"));
assert.equal(f.closed(), 1);
f = fixture();
await f.menu.openParked("parked-pr", { x: 120, y: 120 });
f.press("f");
assert.equal(f.named("XHigh").getAttribute("aria-checked"), "true");
f.press("m");
await settle();
assert.deepEqual(JSON.parse(JSON.stringify(f.unparks)), [["parked-pr", { model: "fable", effort: "max" }]]);
assert.equal(f.closed(), 1);
f = fixture();
await f.resolve();
f.press("Escape");
assert.equal(f.closed(), 1);
console.log("ok   a letter picks its option, through submenus, and tells main the menu closed");
f = fixture();
await f.resolve("a", [{ kind: "act", label: "Task", act: "task", key: "1" }]);
assert.equal(f.buttons()[0].children[1].textContent, "1Task");
f.press("1");
await settle();
assert.deepEqual(f.actions.map(action => action.slice(0, 2)), [["a", "task"]]);
console.log("ok   a numbered option shows its number in front and picks on that digit");

f = fixture();
await f.resolve();
f.press("y");
assert.deepEqual(f.copied, ["task-a"]);
assert.deepEqual(f.notices, [["Copied task-a."]]);
assert.deepEqual(f.actions, []);
assert.ok(f.scrim.hasAttribute("data-hidden"));
assert.equal(f.closed(), 1);
f = fixture();
Object.assign(f.targets[0], { named: "the flaky test hunt" });
await f.resolve();
f.named("Copy name").click();
assert.deepEqual(f.copied, ["the flaky test hunt"]);
f = fixture();
await f.menu.openParked("parked-a", { x: 120, y: 120 });
f.press("c");
assert.deepEqual(f.copied, ["parked-task"]);
assert.deepEqual(f.forgotten, []);
console.log("ok   Copy name puts the name the user set or the real worktree name on the clipboard, for live and parked rows");


f = fixture();
await f.menu.openParked("parked-a", { x: 120, y: 120 });
assert.match(f.panel.textContent, /Parked taskpasse · claude · parked/);
assert.deepEqual(f.buttons().map(button => f.plain(button.children[1])), ["Wake now", "Wake with a message…", "Open", "Opus 5.5", "Fable 5.2", "Astra", "6.2 Sol", "Archive it", "Forget", "Copy name"]);
f.named("Astra").click();
f.named("XHigh").click();
await settle();
assert.deepEqual(JSON.parse(JSON.stringify(f.unparks)), [["parked-a", { model: "astra", effort: "xhigh" }]]);
assert.deepEqual(f.notices, [["done"]]);
f = fixture();
await f.menu.openParked("parked-a", { x: 120, y: 120 });
f.named("Forget").click();
assert.deepEqual(f.forgotten, ["parked-a"]);
f = fixture();
await f.menu.openParked("parked-a", { x: 120, y: 120 });
f.named("Archive it").click();
await settle();
assert.deepEqual(f.archived, ["parked-a"]);
assert.deepEqual(f.notices, [["done", false, true]], "a quiet result stays quiet on its way to Activity");
for (const [wake, waitGroup] of [[{ command: "false" }, "waiting"], [{ at: 99 }, "scheduled"]] as const) {
  f = fixture();
  f.parked.wake = wake;
  f.parked.waitGroup = waitGroup;
  await f.menu.openParked("parked-a", { x: 120, y: 120 });
  f.press("p");
  await settle();
  assert.deepEqual(f.actions, [["parkScheduled", "parked-a", "claude", "old"]]);
  assert.deepEqual(f.unparks, []);
  assert.deepEqual(f.notices, [["done", false, undefined]]);
}
f = fixture();
f.parked.wake = { at: 99 };
await f.menu.openParked("parked-a", { x: 120, y: 120 });
assert.equal(f.buttons().map(button => f.plain(button.children[1]))[0], "Wake now", "with waiting off, a row with a wake has no group and opens the plain parked menu");
assert.match(f.panel.textContent, /· parked/);
for (const [label, kind] of [["Task", "task"], ["Log", "log"]]) {
  f = fixture();
  await f.menu.openParked("parked-a", { x: 120, y: 120 });
  f.named("Open").click();
  f.named(label).click();
  await settle();
  assert.deepEqual(f.opened, [[kind, "parked-a"]]);
}
f = fixture();
await f.menu.openParked("parked-pr", { x: 120, y: 120 });
assert.deepEqual(f.buttons().map(button => f.plain(button.children[1])).slice(0, 3), ["Wake now", "Wake with a message…", "Open"]);
f.named("Open").click();
assert.deepEqual(f.buttons().map(button => f.plain(button.children[1])).slice(1), ["Task", "Log", "PR #3586", "PROJ-6378"]);
f.named("PR #3586").click();
assert.deepEqual(f.opened, [["url", "https://example.test/pull/3586"]]);
assert.ok(f.scrim.hasAttribute("data-hidden"));
f = fixture();
await f.menu.openParked("parked-pr", { x: 120, y: 120 });
assert.equal(f.named("Fable 5.2").getAttribute("aria-label"), "Fable 5.2 (selected)");
assert.equal(f.named("Opus 5.5").getAttribute("aria-label"), "Opus 5.5");
f.named("Fable 5.2").click();
assert.equal(f.named("XHigh").getAttribute("aria-checked"), "true");
assert.equal(f.named("Max").getAttribute("aria-checked"), "false");
f = fixture();
await f.menu.openParked("parked-pr", { x: 120, y: 120 });
f.named("Wake now").click();
await settle();
assert.deepEqual(JSON.parse(JSON.stringify(f.unparks)), [["parked-pr", { model: "fable", effort: "xhigh" }]]);
f = fixture();
await f.menu.openParked("parked-pr", { x: 120, y: 120 });
f.named("Open").click();
f.named("PROJ-6378").click();
assert.deepEqual(f.opened, [["url", "https://example.atlassian.net/browse/PROJ-6378"]]);
console.log("ok   parked rows choose a complete revival configuration or are forgotten from their menu");

f = fixture();
f.setResult({ ok: false, why: "no pane was free" });
await f.menu.openParked("parked-pr", { x: 120, y: 120 });
f.press("m");
assert.equal(f.panel.getAttribute("role"), "dialog");
assert.equal(f.active(), f.field());
f.field().value = "CI is green.";
f.field().dispatch("input");
f.press("Enter", { shiftKey: true });
f.press("Enter", { isComposing: true });
await settle();
assert.deepEqual(f.unparks, [], "a new line and an unfinished composition send nothing");
f.press("Escape");
assert.equal(f.onButton(), "Wake with a message…");
f.press("m");
assert.equal(f.field().value, "CI is green.", "going back keeps what was typed");
f.press("Enter");
await settle();
assert.deepEqual(JSON.parse(JSON.stringify(f.unparks)), [["parked-pr", { model: "fable", effort: "xhigh" }, "CI is green."]]);
assert.deepEqual(f.notices, [["no pane was free", true]]);
f.setResult({ ok: true, note: "done" });
await f.menu.openParked("parked-pr", { x: 120, y: 120 });
f.press("m");
assert.equal(f.field().value, "CI is green.", "a refused wake keeps what was typed");
f.named("Wake").click();
await settle();
await f.menu.openParked("parked-pr", { x: 120, y: 120 });
f.press("m");
assert.equal(f.field().value, "", "a wake that went through clears the draft");
f = fixture();
Object.assign(f.parked, { wake: { at: 99 }, waitGroup: "scheduled", message: { text: "Saved earlier." } });
await f.menu.openParked("parked-a", { x: 120, y: 120 });
f.press("m");
assert.equal(f.field().value, "Saved earlier.", "the message of a failed wake comes back");
f.press("Enter");
await settle();
assert.deepEqual(f.actions, [["wakeScheduled", "parked-a", "Saved earlier."]]);
assert.deepEqual(f.unparks, []);
console.log("ok   a parked or scheduled row wakes with a typed message, which survives going back and a failed wake");

f = fixture();
Object.assign(f.targets[0], { agent: "claude", model: "claude-opus-5-5", effort: "max" });
await f.resolve();
assert.equal(f.panel.getAttribute("aria-describedby"), null);
f.named("Switch to").click();
assert.equal(f.named("Claude").getAttribute("aria-label"), "Claude (selected)");
f.named("Claude").click();
assert.equal(f.named("Opus 5.5").getAttribute("aria-label"), "Opus 5.5 (selected)");
f.named("Opus 5.5").click();
assert.match(f.panel.getAttribute("aria-label")!, /claude · idle: Opus 5.5/);
assert.ok(f.panel.all(node => node.className === "menu-section" && node.textContent === "Opus 5.5").length);
assert.equal(f.named("Max").getAttribute("role"), "menuitemradio");
assert.equal(f.named("Max").getAttribute("aria-checked"), "true");
f.press("End");
f.press(" ");
await settle();
assert.deepEqual(f.actions, [["a", "pick:opus:max"]]);

f = fixture();
Object.assign(f.targets[0], {
  agent: "claude",
  workflow: { name: "sweep", phase: "review", status: "running" },
});
await f.resolve("a", [{ kind: "note", label: "review: a note above the actions" }, ...rowItems(f.targets[0])]);
assert.equal(f.panel.getAttribute("aria-describedby"), "menu-note-0");
assert.match(f.panel.textContent, /review: a note above the actions/);
console.log("ok   model submenus retain their identity and effort checks, and a note is described");

f = fixture();
Object.assign(f.targets[0], { agent: "claude", model: "claude-opus-5-5", effort: "max", address: "task-a:@1.%1" });
await f.resolve();
f.named("Switch to").click();
f.named("Claude").click();
assert.equal(f.named("Opus 5.5 with Chrome").getAttribute("aria-haspopup"), "menu");
f.named("Opus 5.5 with Chrome").click();
f.named("Max").click();
await settle();
assert.deepEqual(f.actions, [["a", "pick:opus:max:chrome"]]);


f = fixture();
f.setResult({ ok: true, note: "Closed task-a — in the bin for 7 days." });
await f.resolve();
const closeItem = f.named("Close");
assert.equal(closeItem.className, "item");
assert.equal(closeItem.getAttribute("aria-haspopup"), null);
closeItem.click();
await settle();
assert.deepEqual(f.actions, [["a", "close"]]);
assert.deepEqual(f.notices, [["Closed task-a — in the bin for 7 days.", false, undefined]]);
assert.ok(f.scrim.hasAttribute("data-hidden"));
console.log("ok   closing a session asks nothing and repeats where it went");

f = fixture();
await f.resolve();
f.press("Tab");
assert.ok(f.scrim.hasAttribute("data-hidden"));
await f.resolve();
f.press("j", { ctrlKey: true });
f.press("ArrowDown");
f.press("j", { ctrlKey: true });
await settle();
assert.deepEqual(f.actions, [["a", "task"]]);
console.log("ok   Escape/Left unwind safely; Tab exits the menu and Ctrl-J follows existing activation keys");

f = fixture();
let opening = f.menu.open("a", { x: 20, y: 20 });
f.press("Escape");
f.requests[0].resolve(rowItems(session()));
await opening;
assert.ok(f.scrim.hasAttribute("data-hidden"));
assert.equal(f.panel.children.length, 0);
f = fixture();
opening = f.menu.open("a", { x: 20, y: 20 });
f.externalClose();
f.requests[0].resolve(rowItems(session()));
await opening;
assert.ok(f.scrim.hasAttribute("data-hidden"));
assert.ok(f.closed() > 0);
f = fixture();
const older = f.menu.open("a", { x: 20, y: 20 });
const newer = f.menu.open("b", { x: 20, y: 20 });
f.requests[1].resolve(rowItems(session("b")));
await newer;
f.requests[0].resolve(rowItems(session("a")));
await older;
assert.match(f.panel.textContent, /Task b/);
assert.doesNotMatch(f.panel.textContent, /Task a/);
f.named("Open").click();
f.named("Log").click();
await settle();
assert.equal(f.actions[0][0], "b");
console.log("ok   delayed responses cannot reopen a dismissed menu or replace a newer target");
f = fixture();
opening = f.menu.open("a", { x: 20, y: 20 });
await f.resolve("b");
f.requests[0].reject(Error("old failure"));
await opening;
assert.match(f.panel.textContent, /Task b/);
assert.deepEqual(f.notices, []);
await f.resolve("b", []);
assert.ok(f.scrim.hasAttribute("data-hidden"));

f = fixture();
opening = f.menu.open("a", { x: 20, y: 20 });
f.requests[0].reject(Error("fixture failure"));
await opening;
assert.ok(f.scrim.hasAttribute("data-hidden"));
assert.equal(f.notices[0][1], true);
await f.resolve();
f.setResult(undefined, true);
f.named("Open").click();
f.named("Log").click();
await settle();
assert.match(String(f.notices.at(-1)![0]), /Check its state/);
f = fixture();
await f.resolve();
f.scrim.dispatch("wheel", { target: f.panel });
assert.equal(f.scrim.hasAttribute("data-hidden"), false);
f.size.clientHeight = 100;
f.window.dispatch("resize");
assert.equal(f.panel.style.top, "10px");
assert.ok(Number.parseInt(f.panel.style.top) + f.panel.offsetHeight <= f.size.clientHeight - 6);
f.scrim.dispatch("wheel");
assert.ok(f.scrim.hasAttribute("data-hidden"));
await f.resolve();
f.setUnder("b");
f.scrim.dispatch("pointerdown", { button: 2, clientX: 10, clientY: 10 });
f.requests.at(-1)!.resolve(rowItems(session("b")));
await settle();
assert.match(f.panel.textContent, /Task b/);
f.externalClose();
assert.ok(f.scrim.hasAttribute("data-hidden"));
console.log("ok   failures, outside dismissal, right-click retargeting and constrained menu geometry");

const mainText = readFileSync(new URL("../../src/main.ts", import.meta.url), "utf8");
const source = ts.createSourceFile("main.ts", mainText, ts.ScriptTarget.Latest, true);
const functions: string[] = [];
let actHandler = "";
function visit(node: ts.Node) {
  if (ts.isFunctionDeclaration(node) && ["keepKeys", "closeRowMenu", "leaveLine", "movedByHand", "claimKeys", "keyLine", "post", "saidTo"].includes(node.name?.text ?? "")) functions.push(node.getText(source));
  if (ts.isCallExpression(node) && node.arguments[0] && ts.isStringLiteral(node.arguments[0]) && node.arguments[0].text === "line:act") actHandler = node.arguments[1].getText(source);
  ts.forEachChild(node, visit);
}
visit(source);
assert.equal(functions.length, 8);
assert.ok(actHandler);
const focused: string[] = [];
const sent: string[] = [];
const handlers = new Map<string, Function>();
const view = (id: string) => ({ webContents: { focus: () => focused.push(id), send: (message: string) => sent.push(message), on: (name: string, callback: Function) => handlers.set(id + name, callback) } });
const lineView = view("line");
const docView = view("document");
let target: Session | undefined = session();
const acts: unknown[][] = [];
const invoked: string[] = [];
const pressed: string[] = [];
const registry: Command[] = [{
  id: "notes", name: "Notes", says: "", group: "plugins", from: "notes",
  keys: ["Cmd+J", "Ctrl+Alt+J"], run: () => { invoked.push("notes"); },
}];
const context = createContext({
  closesLog, commandOfChord, registry, process: { platform: "linux" },
  runRegistered: (command: Command) => command.run(),
  randomUUID: () => "fixture-cleanup",
  popAttention() {},
  terminalKey: () => null, terminal: { owns: () => false, focus: () => false },
  linkedEditor: { owns: () => false, focus: () => false, active: () => false },
  askKey, pressAskCard: (id: string) => pressed.push(id), askCardView: null, shownFace: null, overlayUp: () => true,
  trackerView: view("tracker"), lineView, docView, readView: null, workflowView: null, paletting: false, acting: false, actionsView: null, composing: false, editing: false, sifting: false, listing: false, browsing: false, pruning: false, settling: false, settingsView: null, readOnTop: false, rowMenuUp: true, lineKeyed: false, movedByHandAt: 0, askCardFor: null,
  sweep: () => ({ sessions: target ? [target] : [] }), refresh() {},
  rowAct: (...args: unknown[]) => { acts.push(args); },
});
const api = runInContext(ts.transpileModule(functions.join("\n") + `\n({keepKeys,closeRowMenu,leaveLine,claimKeys,saidTo,actHandler:${actHandler}})`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
}).outputText, context);
api.keepKeys();
assert.equal(focused.at(-1), "line");
api.claimKeys(lineView);
let prevented = false;
handlers.get("linebefore-input-event")!({ preventDefault: () => { prevented = true; } }, { type: "keyDown", key: "Escape", alt: false });
assert.equal(prevented, false);
api.leaveLine();
assert.equal(context.rowMenuUp, true);
assert.equal(focused.at(-1), "line");
assert.deepEqual(sent, []);
api.claimKeys(docView);
handlers.get("documentbefore-mouse-event")!({}, { type: "mouseDown" });
api.leaveLine();
assert.equal(context.rowMenuUp, false);
assert.equal(focused.at(-1), "document");
assert.equal(sent.at(-1), "line:menuClose");
api.closeRowMenu();
assert.equal(sent.length, 2);
handlers.get("documentbefore-input-event")!({ preventDefault: () => { prevented = true; } }, { type: "keyDown", key: "j", control: true, alt: true });
assert.ok(prevented);
assert.deepEqual(invoked, ["notes"]);
console.log("ok   the window dispatches a plugin command by its secondary Alt chord");
context.lineKeyed = true;
api.keepKeys();
assert.equal(focused.at(-1), "line");
context.askCardFor = { face: () => ({ heading: "Post to Slack", buttons: [{ id: "send", label: "Send", key: "s" }] }) };
const cardChord = () => handlers.get("linebefore-input-event")!({ preventDefault() {} }, { type: "keyDown", key: "s", meta: true });
cardChord();
assert.deepEqual(pressed, ["send"], "a card's shortcut answers it while the line holds the keys");
context.readView = view("reader");
cardChord();
assert.deepEqual(pressed, ["send"], "a card covered by a page is not answered");
context.readView = null;
context.movedByHandAt = 0;
api.leaveLine();
assert.equal(focused.at(-1), "line", "focus reaching the document before its mouse event still returns to the line");
handlers.get("documentbefore-mouse-event")!({}, { type: "mouseDown" });
assert.equal(context.lineKeyed, false);
assert.equal(sent.at(-1), "line:keys");
api.keepKeys();
assert.equal(focused.at(-1), "document", "a click on the card takes the keys back from the line");
context.askCardFor = null;
console.log("ok   line navigation leaves the card on screen answerable by shortcut and by click");
const asking = { isDestroyed: () => false, send: (...args: unknown[]) => stepsSent.push(args) };
const stepsSent: unknown[][] = [];
await api.actHandler({ sender: asking }, "a", "close");
assert.deepEqual((acts as unknown[][]).map(act => act.slice(0, 2)), [["a", "close"]]);
((acts as unknown[][])[0]![2] as (step: string) => void)("removing the worktree");
assert.deepEqual(stepsSent, [["teardown:step", "removing the worktree"]]);
const said = api.saidTo({ isDestroyed: () => true, send: () => { throw Error("sent to a closed view"); } });
said("removing the worktree");
console.log("ok   actual frame handlers retain menu focus, return document focus and pass close progress back to the asking view");

f = fixture();
await f.resolve();
f.press("m");
f.press("r");
assert.equal(f.panel.getAttribute("role"), "dialog");
assert.equal(f.panel.getAttribute("aria-modal"), "true");
assert.equal(f.panel.getAttribute("aria-describedby"), "menu-field-hint");
let entry = f.field();
assert.ok(entry, "the rename page has a field");
assert.equal(entry.type, "text");
assert.equal(entry.value, "");
assert.equal(entry.placeholder, "Task a");
assert.equal(entry.maxLength, 60);
assert.equal(f.active(), entry, "the field holds the keys, not a button");
assert.match(f.panel.textContent, /Empty puts the worktree name back\./);
f.press("j", { ctrlKey: true });
assert.deepEqual(f.renames, [], "a menu activation key does not commit the field");
f.press("ArrowDown");
assert.equal(f.active(), entry, "and navigation keys do not walk off it");
entry.value = "the flaky test hunt";
f.press("Enter");
await settle();
assert.deepEqual(f.renames, [["a", "the flaky test hunt"]]);
assert.deepEqual(f.notices, [["Now the flaky test hunt."]]);
assert.ok(f.scrim.hasAttribute("data-hidden"));
assert.deepEqual(f.actions, [], "renaming never goes through the action channel");

f = fixture();
f.targets[0].named = "the flaky test hunt";
await f.resolve();
assert.match(f.panel.textContent, /the flaky test hunt/);
f.named("More").click();
f.named("Rename…").click();
assert.equal(f.field().value, "the flaky test hunt", "the field starts on the name it has");
f.press("Escape");
assert.equal(f.panel.getAttribute("role"), "menu");
assert.equal(f.panel.getAttribute("aria-modal"), null);
assert.equal(f.field(), undefined);
assert.equal(f.onButton(), "Rename…", "and Escape lands back on the item that opened it");
assert.deepEqual(f.renames, []);
f.named("Rename…").click();
f.named("Cancel").click();
assert.deepEqual(f.renames, []);
assert.ok(!f.scrim.hasAttribute("data-hidden"), "Cancel goes back to the actions, it does not shut the menu");

f = fixture();
f.setRenamed({ ok: true, named: undefined });
f.targets[0].named = "the flaky test hunt";
await f.resolve();
f.named("More").click();
f.named("Rename…").click();
f.field().value = "";
f.named("Rename").click();
await settle();
assert.deepEqual(f.renames, [["a", ""]]);
assert.deepEqual(f.notices, [["Back to Task a."]]);

f = fixture();
f.setRenamed({ ok: false, why: "That session is gone." });
await f.resolve();
f.named("More").click();
f.named("Rename…").click();
f.press("Enter");
await settle();
assert.deepEqual(f.notices, [["That session is gone.", true]]);

f = fixture();
f.setRenamed(undefined, true);
await f.resolve();
f.named("More").click();
f.named("Rename…").click();
f.press("Enter");
await settle();
assert.deepEqual(f.notices, [["Task a could not be renamed. Try again.", true]]);
console.log("ok   the rename page holds the keys in its field, commits on Enter and unwinds to the actions");


assert.match(sheet, /max-width:\s*calc\(100vw - 16px\)/);
assert.match(sheet, /max-height:\s*calc\(100vh - 16px\)/);
assert.match(sheet, /\.panel[^{]*\{[^}]*overflow-y:\s*auto/);
const snapshot = process.argv.indexOf("--snapshot");
if (snapshot >= 0) {
  f = fixture();
  f.targets[0].worktree = "review-passe-ui";
  f.targets[0].cwd = "/example/worktrees/passe/review-passe-ui";
  await f.resolve();
  f.panel.style.left = "20px";
  f.panel.style.top = "20px";
  const save = (suffix: string) => writeFileSync(process.argv[snapshot + 1] + suffix + ".html", page.replace(/<body>[\s\S]*<\/body>/, `<body style="width:300px">${f.body.children.map(node => node.html()).join("")}</body>`));
  save("-root");
  f = fixture();
  f.targets[0].worktree = "review-passe-ui";
  f.targets[0].cwd = "/example/worktrees/passe/review-passe-ui";
  await f.resolve();
  f.named("More").click();
  f.named("Rename\u2026").click();
  f.panel.style.left = "20px";
  f.panel.style.top = "20px";
  save("-rename");
}
console.log("\nall ok");
