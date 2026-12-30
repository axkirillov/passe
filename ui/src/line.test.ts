import { browserCatalog as fixtureCatalog } from "../../src/fixture-catalog.ts";
import { lineWith, senderOf } from "../../plugins/line/index.ts";

import { relayFixture } from "../../src/fixture-requests.ts";
const stockLine = lineWith(() => ({}));
const lineSender = (onScreen: Parameters<typeof senderOf>[1]) => senderOf({ sender: { group: "relay" } }, onScreen);
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createContext, runInContext } from "node:vm";
import { buildSync } from "esbuild";
import { placeWaits, type Line, type ParkedRow, type Session } from "../../src/line.ts";
import { bundledWaiting } from "../../src/waiting.ts";

let waitingOn = true;
import type { Parked } from "../../src/parked.ts";
import { rowItems, scheduledItems } from "../../plugins/row-actions/menus.ts";
import type { ActivityUpdate } from "../../src/activity.ts";
import type { DoneItem } from "../../src/done-item.ts";
import type { InboxItem } from "../../src/inbox-item.ts";
import type { LineNavigationAction, LineNavigationKeyEvent, LineNavigationKeys, LineNavigationState, LineSender } from "../../src/plugins.ts";

type Listener = (event: { stopPropagation(): void; preventDefault(): void }) => void;
let active: Element | undefined;
let created: Element[] | undefined;

class Element {
  tag: string;
  ownId = "";
  get id(): string { return this.ownId; }
  set id(id: string) {
    this.ownId = id;
    if (id) elements.set(id, this);
  }
  title = "";
  scrollTop = 0;
  className = "";
  children: Element[] = [];
  parent: Element | null = null;
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  attributes = new Map<string, string>();
  listeners = new Map<string, Listener[]>();
  text = "";
  value = "";
  classList = { add: (name: string) => { this.className = `${this.className} ${name}`.trim(); } };

  constructor(tag = "div") { this.tag = tag; created?.push(this); }
  get textContent(): string { return this.text + this.children.map(child => child.textContent).join(""); }
  set textContent(text: string) { this.text = text; this.replaceChildren(); }
  append(...children: (Element | string)[]) {
    for (const one of children) {
      const child = typeof one === "string" ? Object.assign(new Element("#text"), { text: one }) : one;
      child.parent = this;
      this.children.push(child);
    }
  }
  prepend(...children: Element[]) {
    for (const child of children) child.parent = this;
    this.children.unshift(...children);
  }
  remove() {
    if (!this.parent) return;
    this.parent.children.splice(this.parent.children.indexOf(this), 1);
    this.parent = null;
  }
  cloneNode(): Element {
    const copy = Object.assign(new Element(this.tag), { className: this.className, title: this.title, text: this.text, style: { ...this.style }, dataset: { ...this.dataset } });
    copy.attributes = new Map(this.attributes);
    copy.append(...this.children.map(child => child.cloneNode()));
    return copy;
  }
  scrollIntoView() {}
  getBoundingClientRect() { return { left: 10, top: 40, width: 300, height: 60 }; }
  replaceChildren(...children: Element[]) {
    for (const child of this.children) child.parent = null;
    this.children = [];
    this.append(...children);
  }
  before(...nodes: Element[]) {
    if (!this.parent) return;
    const at = this.parent.children.indexOf(this);
    for (const node of nodes) node.parent = this.parent;
    this.parent.children.splice(at, 0, ...nodes);
  }
  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  hasAttribute(name: string) { return this.attributes.has(name); }
  getAttribute(name: string) { return this.attributes.get(name) ?? null; }
  removeAttribute(name: string) { this.attributes.delete(name); }
  toggleAttribute(name: string, on: boolean) {
    if (on) this.attributes.set(name, "");
    else this.attributes.delete(name);
  }
  addEventListener(name: string, listener: Listener) {
    this.listeners.set(name, [...this.listeners.get(name) ?? [], listener]);
  }
  click({ shiftKey = false } = {}) {
    let stopped = false;
    const event = { shiftKey, stopPropagation: () => { stopped = true; }, preventDefault() {} };
    for (let node: Element | null = this; node && !stopped; node = node.parent) {
      for (const listener of node.listeners.get("click") ?? []) listener(event);
    }
  }
  focus() { active = this; }
  blur() { if (active === this) active = undefined; }
  contains(node: Element): boolean { return this === node || this.children.some(child => child.contains(node)); }
  querySelector(selector: string): Element | undefined {
    return this.querySelectorAll(selector)[0];
  }
  querySelectorAll(selector: string): Element[] {
    const matches = (child: Element) => selector.split(", ").some(one =>
      one.startsWith(".") ? child.className.split(" ").includes(one.slice(1))
        : one.startsWith("[data-") ? one.slice(6, -1) in child.dataset || child.attributes.has(one.slice(1, -1))
        : child.tag === one);
    return this.children.flatMap(child => [...(matches(child) ? [child] : []), ...child.querySelectorAll(selector)]);
  }
  find(className: string): Element | undefined {
    if (this.className.split(" ").includes(className)) return this;
    return this.children.map(child => child.find(className)).find(Boolean);
  }
  html(): string {
    const attributes = new Map(this.attributes);
    if (this.id) attributes.set("id", this.id);
    if (this.title) attributes.set("title", this.title);
    if (this.className) attributes.set("class", this.className);
    if (Object.keys(this.style).length) attributes.set("style", Object.entries(this.style).map(([key, value]) => `${key}:${value}`).join(";"));
    for (const [key, value] of Object.entries(this.dataset)) attributes.set(`data-${key}`, value);
    const attrs = [...attributes].map(([key, value]) => ` ${key}="${escape(value)}"`).join("");
    return `<${this.tag}${attrs}>${escape(this.text)}${this.children.map(child => child.html()).join("")}</${this.tag}>`;
  }
}

function escape(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

const code = buildSync({
  entryPoints: [fileURLToPath(new URL("./line.ts", import.meta.url))],
  bundle: true, write: false, format: "iife", platform: "browser", loader: { ".css": "text" },
}).outputFiles[0].text;
const page = readFileSync(new URL("../line.html", import.meta.url), "utf8")
  .replace("</head>", `<style>${readFileSync(new URL("../../plugins/line/panel.css", import.meta.url), "utf8")}</style></head>`);
const elements = new Map<string, Element>();
const element = (id: string) => {
  if (!elements.has(id)) elements.set(id, Object.assign(new Element(), { id }));
  return elements.get(id)!;
};
const body = new Element("body");
const head = new Element("head");
assert.doesNotMatch(page, /id="line-buttons"/);
body.append(element("line"));
assert.doesNotMatch(page, /id="activity"/);
const trackerPage = readFileSync(new URL("../tracker.html", import.meta.url), "utf8");
assert.ok(trackerPage.indexOf('class="left-tabs"') < trackerPage.indexOf('id="limits"'));
const tablist = Object.assign(new Element(), { className: "left-tabs" });
element("top").append(tablist);
let tabsHandler!: (tabs: import("../../src/panels.ts").Tab[]) => void;
const actions: string[] = [];
const keydowns: ((event: unknown) => void)[] = [];
let keys!: (on: boolean) => void;
type FilterSpec = import("../../src/line-filters.ts").LineFilter;
const groupFilters: FilterSpec[] = [{ field: "group", label: "Group", foldable: false }];
let render!: (line: Line & { lineFilters?: FilterSpec[]; sender?: LineSender; groups?: import("../../src/plugins.ts").LineGroup[] }) => void;
let activity!: (update: ActivityUpdate) => void;
let say!: (words: string) => void;
let inboxItems!: (items: InboxItem[]) => void;
let doneItems!: (items: DoneItem[] | null) => void;
const alphabet = [..."abcdefghijklmnopqrstuvwxyz"];
const rowDigits = [..."123456789"];
function testAssignNavKeys(state: LineNavigationState): LineNavigationKeys {
  const taken = new Set<string>();
  const groups: Record<string, string> = {};
  for (const group of state.groups) {
    const letter =
      [...group.title.toLowerCase()].find((ch) => /[a-z]/.test(ch) && !taken.has(ch)) ??
      alphabet.find((ch) => !taken.has(ch));
    if (!letter) continue;
    taken.add(letter);
    groups[group.id] = letter;
  }
  const pool = [...rowDigits, ...alphabet.filter((ch) => !taken.has(ch))];
  const rows: Record<string, string> = {};
  state.rows.slice(0, pool.length).forEach((row, index) => {
    rows[row.key] = pool[index]!;
  });
  return { groups, rows };
}
function testPressNavKey(event: LineNavigationKeyEvent, state: LineNavigationState): LineNavigationAction {
  if (event.key === "Escape") return { kind: "release" };
  if (event.shift || event.key.length !== 1) return { kind: "none" };
  const assigned = testAssignNavKeys(state);
  for (const [id, key] of Object.entries(assigned.groups ?? {})) {
    if (key === event.key) return { kind: "group", id };
  }
  for (const [rowKey, key] of Object.entries(assigned.rows ?? {})) {
    if (key === event.key) return { kind: "row", key: rowKey };
  }
  return { kind: "none" };
}

const context = createContext({
  HTMLElement: Element, setInterval: () => 1, clearInterval() {},
  document: { body, head, querySelector: (selector: string) => selector === ".left-tabs" ? tablist : undefined, documentElement: { clientWidth: 380, clientHeight: 500 }, get activeElement() { return active; }, getElementById: element, createElement: (tag: string) => new Element(tag), createElementNS: (_: string, tag: string) => new Element(tag), addEventListener: (name: string, listener: (event: unknown) => void) => { if (name === "keydown") keydowns.push(listener); } },
  window: { addEventListener() {} },
  passe: {
    modelCatalog: fixtureCatalog,
    models: () => fixtureCatalog,
    notify: (words: string, bad: boolean) => {
      if (words) activity({ id: `line-${words}`, title: bad ? "Needs attention" : "Done", state: bad ? "attention" : "success", detail: words });
    },
    linePanel: { onPanel: (handler: (panel: import("../../src/panels.ts").LinePanelRef) => void) => handler({ plugin: "line" }) },
    onLine: (callback: typeof render) => { render = line => { const placed = { ...line, ...placeWaits([...line.parked, ...line.scheduled], waitingOn ? bundledWaiting() : undefined, line.scannedAt) }; callback({ lineFilters: groupFilters, groups: stockLine.groups(placed, relayFixture.lineContribution.groups?.({ ...placed, sessions: placed.sessions.map(row => row.request ? { ...row, request: { ...row.request, round: "sample" } } : row) })), ...placed }); }; },
    pressLineButton: async (id: string, group: string) => { actions.push(`button:${id}:${group}`); return { ok: true, note: "requests sent" }; },
    groupMenuOpened: () => actions.push("groupMenuOpened"),
    onMenuClose() {},
    onKeys: (handler: typeof keys) => { keys = handler; },
    releaseKeys: () => actions.push("release"),
    lineNav: {
      keys: (state: LineNavigationState) => testAssignNavKeys(state),
      press: (event: LineNavigationKeyEvent, state: LineNavigationState) => testPressNavKey(event, state),
    },
    menu: (id: string) => {
      actions.push(`menu:${id}`);
      return Promise.resolve(id === "s1" ? rowItems(session({ sessionId: id })) : []);
    },
    act: async (id: string, action: string) => { actions.push(`${action}:${id}`); },
    parkScheduled: async (key: string) => { actions.push(`parkScheduled:${key}`); return { ok: true, note: "parked" }; },
    onSay: (handler: typeof say) => { say = handler; },
    onActivity: (handler: typeof activity) => { activity = handler; },
    panels: { onTabs: (handler: typeof tabsHandler) => { tabsHandler = handler; }, onMessage() {}, send: async () => undefined, openUrl() {} },
    dismissActivity: () => {},
    errors: { action: () => Promise.resolve(undefined), act() {} },
    inbox: {
      onItems: (handler: typeof inboxItems) => { inboxItems = handler; },
      open: (id?: string) => actions.push(`inbox:${id ?? "new"}`),
      openTicket: (id: string) => actions.push(`inboxTicket:${id}`),
    },
    done: {
      onItems: (handler: typeof doneItems) => { doneItems = handler; },
      open: (id: string) => actions.push(`done:${id}`),
      openLink: (id: string) => actions.push(`doneLink:${id}`),
    },
    focus: (id: string) => actions.push(`focus:${id}`),
    openUrl: (url: string) => actions.push(`url:${url}`),
    parkedMenu: () => Promise.resolve(scheduledItems()),
    restore: (id: string) => actions.push(`restore:${id}`),
    forget: (id: string) => actions.push(`forget:${id}`),
    askWake: () => actions.push("askWake"),
    menuClosed: () => actions.push("menuClosed"),
    reviveStray: (id: string) => {
      actions.push(`revive:${id}`);
      return Promise.resolve({ ok: true, note: "brought it back" });
    },
  },
});
runInContext(code, context);
assert.equal(typeof activity, "undefined");
const tabsCode = buildSync({
  stdin: {
    resolveDir: fileURLToPath(new URL(".", import.meta.url)),
    contents: `
      import { startTabs } from "./tab-host.ts";
      import { mount as activity } from "../../plugins/activity-tab/panel.ts";
      import { mount as inbox } from "../../plugins/inbox-tab/panel.ts";
      import { mount as done } from "../../plugins/done-tab/panel.ts";
      startTabs(async tab => ({ activity, inbox, done })[tab.id]);
    `,
  },
  bundle: true, write: false, format: "iife", platform: "browser", loader: { ".css": "text" },
}).outputFiles[0].text;
runInContext(tabsCode, context);
tabsHandler(["activity", "inbox", "done"].map(id => ({ id, title: id, plugin: `${id}-tab`, module: id })));
await new Promise(resolve => setImmediate(resolve));
assert.deepEqual(tablist.children.map(tab => tab.id), ["activity-tab", "inbox-tab", "done-tab"]);
for (const panel of element("top").children.filter(child => child.dataset.panel)) elements.set(panel.dataset.panel, panel);
for (const tab of tablist.children) elements.set(tab.id, tab);
const countOf = (tab: string) => element(tab).querySelector(".count")!.textContent;
const activityHost = element("activity");
const control = (key: string) => {
  const found = activityHost.querySelectorAll("button").find(button => button.dataset.activityControl === key);
  assert.ok(found, `activity control ${key}`);
  return found;
};

const now = Date.now();
function session(overrides: Partial<Session> = {}): Session {
  return {
    agent: "pi", pid: 1, sessionId: "fixture", cwd: "/fixture", name: "fixture", repo: "passe",
    worktree: "review-passe-ui", address: "fixture-pane", status: "idle", steps: [], first: false,
    tooFull: false,
    bucket: "idle", since: now - 60_000, detail: "turn ended, nothing running", ...overrides,
  };
}
const chips = () => element("filter").children;
const picked = () => chips().find(chip => chip.getAttribute("aria-pressed") === "true")?.dataset.state;
function pick(state: string, modifiers?: { shiftKey: boolean }) {
  chips().find(chip => chip.dataset.state === state)!.click(modifiers);
}
const options = () => chips().filter(chip => !chip.hasAttribute("data-hidden")).map(chip => chip.textContent);
function draw(...sessions: Session[]) {
  const first = sessions[0];
  pick(first?.bucket === "needsYou" ? first.request ? "relay" : "promptUp" : first?.bucket ?? "working");
  render({ sessions, gone: [], scheduled: [], parked: [], scannedAt: now });
  return element("list").children.filter(row => row.className === "row");
}

const blank: Line = { sessions: [], gone: [], scheduled: [], parked: [], scannedAt: now };
const staleBar = element("stale");
render({ ...blank, loading: true });
assert.equal(element("empty").textContent, "loading sessions…");
assert.deepEqual(options(), ["relay", "working", "scheduled", "waiting", "parked", "prompt up", "idle", "expos", "no window", "lost"], "while loading, every state is offered");
assert.equal(picked(), "working", "the line opens on working");
assert.equal(body.querySelectorAll("select").length, 0, "the states are passe's own chips, not a native control");
assert.equal(chips().filter(chip => chip.getAttribute("aria-pressed") === "true").length, 1, "one chip is pressed at a time");
assert.equal(element("clock").textContent, "");
render({ ...blank, loading: true, readProblem: "line refresh failed — retrying" });
assert.equal(staleBar.hasAttribute("data-hidden"), false);
assert.match(staleBar.textContent, /failed/);
assert.equal(element("empty").textContent, "loading sessions…");
pick("idle");
render({ ...blank, sessions: [session()], readAge: 7000, readProblem: "line refresh failed — retrying" });
assert.equal(element("list").querySelectorAll("[data-session]").length, 1);
assert.equal(staleBar.hasAttribute("data-hidden"), false);
assert.match(staleBar.textContent, /failed.*everything below is that old/);
assert.equal(element("clock").hasAttribute("data-stale"), true);
render({ ...blank, sessions: [session()] });
assert.equal(staleBar.hasAttribute("data-hidden"), true);
assert.equal(element("clock").hasAttribute("data-stale"), false);
render(blank);
assert.equal(element("list").children.length, 0, "an empty scan removes old keyboard targets as well as hiding the list");
assert.equal(element("empty").textContent, "nothing idle");
console.log("ok   loading, failed, stale and recovered line states remain distinct; empty scans clear rows");

const crowded = session({
  bucket: "working", status: "shell", detail: "in a shell call", first: true,
  context: 150_000, tooFull: true, model: "gpt-5.4", effort: "high",
  pr: { number: 123, url: "https://example.test/pull/123" },
  ticket: { key: "PROJ-6378", url: "https://example.atlassian.net/browse/PROJ-6378" },
  request: { onScreen: true },
});
let [row] = draw(crowded);
assert.deepEqual(row.find("top")!.children.map(child => child.className), ["harness-mark", "maker", "what", "age"]);
assert.equal(row.find("maker")!.dataset.maker, "openai");
assert.equal(row.find("what")!.textContent, "Review passe UI");
assert.deepEqual(row.find("meta")!.children.map(child => child.className), ["repo", "pr ref link", "ticket ref link", "full brim", "rig", "first"]);
assert.match(row.find("rig")!.textContent, /high/i);
assert.equal(row.find("detail"), undefined, "the icon says a common working status");
assert.equal(row.find("status-icon")!.dataset.status, "shell");
assert.equal(row.find("status-icon")!.attributes.get("aria-label"), "in a shell call");
assert.equal(row.find("status-icon")!.title, "", "a native tooltip would open late");
assert.equal(row.hasAttribute("data-screen"), false, "the relay flag alone does not highlight a row");
row.find("pr")!.click();
assert.deepEqual(actions.splice(0), ["url:https://example.test/pull/123"]);
assert.equal(row.find("ticket")!.textContent, "PROJ-6378");
row.find("ticket")!.click();
assert.deepEqual(actions.splice(0), ["url:https://example.atlassian.net/browse/PROJ-6378"]);
row.find("what")!.click();
assert.deepEqual(actions.splice(0), ["focus:fixture-pane"]);
console.log("ok   crowded rows protect identity, preserve metadata and retain click targets");

for (const other of [{ driver: "codex" }, { agent: "claude" as const }, { status: "starting" }, { status: "unseen" }]) {
  const [otherRow] = draw(session(other));
  assert.equal(otherRow.find("harness-mark"), undefined);
}

for (const [status, label] of [["running", "bug · deploy"], ["blocked", "bug · deploy · blocked"]]) {
  [row] = draw(session({ bucket: "working", detail: "mid-turn", workflow: { name: "bug", phase: "deploy", status } }));
  assert.deepEqual(row.querySelectorAll(".detail").map(detail => detail.textContent), [label]);
  assert.equal(row.find("status-icon")!.dataset.status, "midTurn");
}

const plain = session();
[row] = draw(plain);
assert.equal(row.find("what")!.textContent, "Review passe UI", "a worktree name reads as a title");
assert.equal(row.find("what")!.title, plain.cwd);
assert.equal(row.find("tree"), undefined, "an unnamed row says its worktree once");
const renamed = session({ named: "the flaky test hunt" });
[row] = draw(renamed);
assert.equal(row.find("what")!.textContent, "the flaky test hunt");
assert.equal(row.find("what")!.title, renamed.cwd);
assert.deepEqual(row.find("meta")!.children.map(child => child.className), ["repo", "tree"]);
assert.equal(row.find("tree")!.textContent, renamed.worktree, "the worktree drops to the grey line, it is not lost");
[row] = draw(session({ named: "named without a repo", repo: undefined }));
assert.deepEqual(row.find("meta")!.children.map(child => child.className), ["tree"]);
row.find("what")!.click();
assert.deepEqual(actions.splice(0), ["focus:fixture-pane"], "the headline still focuses the pane when it is a name");
console.log("ok   a named row wears its name and keeps its worktree on the grey line");

const spoken = { lastWords: "Tests pass." };
[row] = draw(session({ ...spoken, model: "gpt-5.4", effort: "high" } as Partial<Session>));
assert.equal(row.find("words"), undefined, "a session row shows no chat");
pick("lost");
render({ sessions: [], gone: [{ sessionId: "gone", agent: "claude", cwd: "/fixture", name: "fixture", worktree: "a-gone-task", status: "busy", seenAt: now - 60_000, ...spoken }], scheduled: [], parked: [], scannedAt: now });
assert.equal(element("list").children.find(child => child.className === "row lost")!.find("words"), undefined, "a lost row shows no chat");
pick("expos");
render({ sessions: [], gone: [], scheduled: [], parked: [], expos: [session({ sessionId: "expo", worktree: "expo-1", detail: "routing", ...spoken } as Partial<Session>)], scannedAt: now });
assert.equal(element("list").children.find(child => child.className === "row expo")!.find("words"), undefined, "an expo row shows no chat");
console.log("ok   no row on the line shows what its agent said");

[row] = draw(session({ model: "gpt-5.4", effort: "high" }));
assert.equal(row.find("detail"), undefined);
assert.match(row.find("rig")!.textContent, /high/i);
for (const [bucket, detail] of [
  ["idle", "turn ended, nothing running · restart queued"],
  ["needsYou", "request · Choose the line-row layout"],
  ["working", "mid-turn · restarting at Max"],
  ["working", "in a shell call · restarting at high once it stops"],
  ["noWindow", "window gone — relay still waiting"],
  ["working", "turn ended, nothing running"],
] as const) {
  [row] = draw(session({ bucket, detail }));
  assert.equal(row.find("detail")!.textContent, detail);
}
[row] = draw(session({ bucket: "working", detail: "waiting on background job" }));
assert.equal(row.style.color, "var(--working)");
assert.equal(row.find("detail"), undefined);
assert.equal(row.find("status-icon")!.attributes.get("aria-label"), "waiting on background job");
for (const [overrides, icon, words] of [
  [{ bucket: "working", detail: "starting up" }, "starting", undefined],
  [{ bucket: "working", detail: "mid-turn · restarting at Max" }, "midTurn", "mid-turn · restarting at Max"],
  [{ bucket: "working", detail: "handing off to Pi" }, undefined, "handing off to Pi"],
  [{ bucket: "needsYou", detail: "prompt up in its pane" }, "prompt", "prompt up in its pane"],
  [{ bucket: "needsYou", detail: "request · Pick a layout", request: { onScreen: false } }, "document", "request · Pick a layout"],
  [{ bucket: "noWindow", detail: "window gone — still running" }, "windowGone", "window gone — still running"],
  [{}, undefined, undefined],
] as const) {
  render({ ...blank, sessions: [session(overrides)] });
  [row] = draw(session(overrides));
  assert.equal(row.find("status-icon")?.dataset.status, icon);
  assert.equal(row.find("detail")?.textContent, words);
}
console.log("ok   an icon replaces the words of a common working status; every other status keeps its words");
[row] = draw(session({ agent: "pi", repo: undefined, since: undefined }));
assert.equal(row.find("meta"), undefined);
assert.deepEqual(row.find("top")!.children.map(child => child.className), ["harness-mark", "what"]);
console.log("ok   only generic idle detail disappears; exceptions and metadata-free rows remain sound");

for (const agent of ["claude", "pi"] as const) {
  for (const bucket of ["needsYou", "idle", "working"] as const) {
    [row] = draw(session({ agent, bucket, detail: "in a shell call" }));
    assert.equal(row.find("what")!.style.color, undefined, `a ${agent} row in ${bucket} names itself in the title colour`);
    assert.equal(row.style.color, `var(--${bucket === "needsYou" ? "needs" : bucket})`, "the row still carries its bucket");
  }
}
render({
  sessions: [],
  gone: [{ sessionId: "gone", agent: "claude", cwd: "/fixture", name: "fixture", worktree: "a-gone-task", status: "busy", seenAt: now - 60_000 }],
  scheduled: [], parked: [{ key: "p", cwd: "/fixture", mode: "park", agent: "pi", worktree: "a-parked-task", sessionId: "parked", pid: 2, askedAt: now }],
  scannedAt: now,
});
for (const [state, className] of [["lost", "row lost"], ["parked", "row parked"]]) {
  pick(state);
  const other = element("list").children.find(child => child.className === className)!;
  assert.equal(other.find("what")!.style.color, undefined, `${className} keeps the colour its section gives it`);
}
const parked = element("list").children.find(child => child.className === "row parked")!;
assert.equal(parked.dataset.parked, "p");
assert.equal(parked.find("acts"), undefined);
assert.equal(parked.listeners.get("contextmenu")?.length, 1);
assert.equal(parked.find("workflow-phase"), undefined);
assert.equal(parked.find("pr"), undefined);
assert.equal(parked.find("meta"), undefined);
assert.equal(parked.find("detail")!.textContent, "parked without a note");
assert.equal(parked.find("words"), undefined);
render({
  sessions: [], gone: [],
  scheduled: [], parked: [{ key: "p", cwd: "/fixture", mode: "park", agent: "pi", worktree: "a-parked-task", repo: "admin-service", sessionId: "parked", pid: 2, askedAt: now, workflowPhase: "release · review", note: "Review the changes", pr: { number: 3586, url: "https://example.test/pull/3586" }, ticket: { key: "PROJ-6378", url: "https://example.atlassian.net/browse/PROJ-6378" } }],
  scannedAt: now,
});
const parkedWithPr = element("list").children.find(child => child.className === "row parked")!;
assert.deepEqual(parkedWithPr.find("meta")!.children.map(child => child.className), ["repo", "pr ref link", "ticket ref link", "workflow-phase"]);
assert.equal(parkedWithPr.find("workflow-phase")!.textContent, "release · review");
assert.equal(parkedWithPr.find("words")!.textContent, "Review the changes");
assert.equal(parkedWithPr.find("detail"), undefined, "the note replaces its announcement");
assert.equal(parkedWithPr.find("pr")!.textContent, "#3586");
parkedWithPr.find("pr")!.click();
assert.deepEqual(actions.splice(0), ["url:https://example.test/pull/3586"]);
parkedWithPr.find("ticket")!.click();
assert.deepEqual(actions.splice(0), ["url:https://example.atlassian.net/browse/PROJ-6378"]);
const attached = [17, 18].map(number => ({ number, url: `https://example.test/pull/${number}` }));
[row] = draw(session({ pr: attached[0], prs: attached }));
const badges = row.find("meta")!.children.filter(child => child.className === "pr ref link");
assert.deepEqual(badges.map(child => child.textContent), ["#17", "#18"]);
for (const badge of badges) badge.click();
assert.deepEqual(actions.splice(0), attached.map(pr => `url:${pr.url}`));
console.log("ok   every live row names itself in one colour; parked rows open their model menu only on right-click");

[row] = draw(session({ address: undefined, bucket: "noWindow", detail: "window gone — still running" }));
assert.equal(row.hasAttribute("data-dead"), true);
row.click();
assert.deepEqual(actions.splice(0), []);
assert.equal(row.find("acts")!.textContent, "bring it backend it");
row.find("acts")!.children[0].click();
[row] = element("list").children.filter(child => child.className === "row");
assert.equal(row.find("found")!.textContent, "stop pid 1 and resume it in a new pane?");
row.find("acts")!.children[2].click();
[row] = element("list").children.filter(child => child.className === "row");
assert.equal(row.find("acts")!.textContent, "bring it backend it");
assert.deepEqual(actions.splice(0), []);
row.find("acts")!.children[0].click();
[row] = element("list").children.filter(child => child.className === "row");
row.find("acts")!.children[1].click();
assert.deepEqual(actions.splice(0), ["revive:fixture"]);
await new Promise(resolve => setImmediate(resolve));
assert.match(activityHost.textContent, /brought it back/);
control("history").click();
control("clear").click();
control("history").click();
assert.equal(countOf("activity-tab"), "");
pick("lost");
render({ sessions: [], gone: [{ sessionId: "gone", agent: "claude", cwd: "/fixture", name: "fixture", worktree: "a-long-restorable-task", repo: "passe", status: "busy", seenAt: now - 60_000 }], scheduled: [], parked: [], scannedAt: now });
row = element("list").children.find(child => child.className === "row lost")!;
assert.deepEqual(row.find("top")!.children.map(child => child.className), ["maker", "what", "age"]);
assert.equal(row.find("maker")!.dataset.maker, "claude", "a Claude Code row that never said its model still runs Claude");
assert.equal(row.find("meta")!.textContent, "passe");
assert.equal(row.find("detail")!.textContent, "mid-turn when it went");
row.find("acts")!.children[0].click();
row.find("acts")!.children[1].click();
assert.deepEqual(actions.splice(0), ["restore:gone", "forget:gone"]);
render({ sessions: [], gone: [{ sessionId: "gone", agent: "pi", cwd: "/fixture", name: "fixture", worktree: "a-pi-task", repo: "passe", status: "busy", seenAt: now - 60_000 }], scheduled: [], parked: [], scannedAt: now });
row = element("list").children.find(child => child.className === "row lost")!;
assert.deepEqual(row.find("meta")!.children.map(child => child.className), ["repo"]);
assert.equal(row.find("maker"), undefined, "a pi row that never said its model shows no maker");
render({ sessions: [], gone: [{ sessionId: "gone", agent: "pi", cwd: "/fixture", name: "fixture", worktree: "a-pi-task", status: "busy", seenAt: now - 60_000, model: "claude-sonnet-5-5", provider: "anthropic" }], scheduled: [], parked: [], scannedAt: now });
row = element("list").children.find(child => child.className === "row lost")!;
assert.equal(row.find("maker")!.dataset.maker, "claude");
pick("parked");
render({ sessions: [], gone: [], scheduled: [], parked: [{ key: "p", cwd: "/fixture", mode: "park", agent: "pi", worktree: "a-parked-task", sessionId: "parked", pid: 2, askedAt: now, model: "gpt-6.2-sol", provider: "openai-codex" }], scannedAt: now });
row = element("list").children.find(child => child.className === "row parked")!;
assert.deepEqual(row.find("top")!.children.map(child => child.className), ["maker", "what"]);
assert.equal(row.find("maker")!.dataset.maker, "openai");
console.log("ok   stranded and restorable rows keep their actions and explanations, and lost and parked rows wear their model's maker");

function waiting(overrides: Partial<Parked> = {}): Parked {
  return {
    key: "s", cwd: "/fixture", mode: "park", agent: "claude", worktree: "a-waiting-task", repo: "passe",
    sessionId: "waiting", pid: 3, askedAt: now - 7_200_000, parkedAt: now - 3_600_000,
    model: "claude-opus-5-5", note: "Waiting for CI.", wake: { command: "gh run view 1 --exit-status" }, ...overrides,
  };
}
const byTime: ParkedRow = { ...waiting(), key: "t", worktree: "a-scheduled-task", wake: { at: now + 3_600_000 }, workflowPhase: "release · deploy" };
function drawWakes(state: "waiting" | "scheduled", ...ones: ParkedRow[]) {
  pick(state);
  render({ ...blank, scheduled: ones });
  return element("list").children;
}
const children = drawWakes("waiting", waiting({ checkedAt: now - 120_000 }), byTime);
assert.deepEqual(options(), ["scheduled 1", "waiting 1"]);
assert.deepEqual(children.map(child => child.className), ["row wake"], "the picked chip names the state, so its rows carry no heading");
row = children[0];
assert.equal(row.dataset.parked, "s");
assert.equal(row.hasAttribute("data-ready"), false);
assert.equal(row.find("what")!.textContent, "A waiting task");
assert.equal(row.find("workflow-phase"), undefined);
assert.equal(row.find("maker")!.dataset.maker, "claude");
assert.deepEqual(row.find("top")!.children.map(child => child.className), ["maker", "what", "age"], "no wake-status icon");
assert.equal(row.find("detail")!.textContent, "gh run view 1 --exit-status");
assert.equal(row.find("stalled"), undefined, "a check within three intervals is not reported");
assert.equal(row.find("words"), undefined, "a waiting row leaves its handoff note for the session that wakes");
assert.equal(row.listeners.get("contextmenu")?.length, 1);
row.click();
assert.deepEqual(actions.splice(0), [], "a row still waiting does not ask");
assert.equal(drawWakes("waiting", waiting({ checkedAt: now - 120_000, wake: { command: "gh run view 1 --exit-status", waitingOn: "CI on the fix to go green" } }))[0].find("detail")!.textContent, "CI on the fix to go green", "a session that said what it waits for shows those words, not the command");
assert.equal(drawWakes("waiting", waiting({ checkedAt: now - 300_000 }))[0].find("stalled")!.textContent, "last checked 5m ago", "a check that is overdue is reported on the row");
console.log("ok   Waiting shows conditions and reports overdue checks, with no wake-status icon");

row = drawWakes("scheduled", waiting(), byTime)[0];
assert.equal(element("list").children.length, 1);
assert.equal(row.dataset.parked, "t");
assert.match(row.find("detail")!.textContent, /^wake at /);
assert.equal(row.find("workflow-phase")!.textContent, "release · deploy");
assert.equal(row.find("wait"), undefined);
assert.equal(row.find("stalled"), undefined);
row.click();
assert.deepEqual(actions.splice(0), [], "a row scheduled in the future does not ask");

const readyWakes = [
  { ...waiting({ readyAt: now - 1000 }), workflowPhase: "release · review" },
  { ...byTime, readyAt: now - 1000, wake: { at: now - 1000 } },
];
for (const [state, key, detail] of [
  ["waiting", "s", /^ready to wake: gh run view 1 --exit-status exited 0$/],
  ["scheduled", "t", /^ready to wake: scheduled for /],
] as const) {
  const ready = drawWakes(state, ...readyWakes);
  assert.deepEqual(ready.map(child => child.dataset.parked), [key], "readiness does not move a row between groups");
  assert.equal(ready[0].hasAttribute("data-ready"), true);
  assert.match(ready[0].find("detail")!.textContent, detail);
  assert.equal(ready[0].find("workflow-phase")!.textContent, state === "scheduled" ? "release · deploy" : "release · review");
  assert.equal(ready[0].find("wait"), undefined);
  ready[0].click();
  assert.deepEqual(actions.splice(0), ["askWake"], "a click on a ready row opens the wake card");
  keys(true);
  press("1");
  await new Promise(resolve => setImmediate(resolve));
  assert.match(body.textContent, /wWake now/);
  assert.match(body.find("panel")!.getAttribute("aria-label")!, new RegExp(` · ${state}: session actions$`));
  press("Escape");
  keys(false);
  assert.deepEqual(actions.splice(0), ["menuClosed"]);
}
assert.doesNotMatch(page, /id="ready"/, "the pane has no box of its own");
console.log("ok   Scheduled shows wake times and ready rows in both groups open the wake card");

const waitChips = () => chips().map(chip => chip.dataset.state).filter(state => state === "scheduled" || state === "waiting");
waitingOn = false;
render({ ...blank, scheduled: [waiting(), byTime] });
assert.deepEqual(waitChips(), [], "with waiting off, its groups have no chips");
pick("parked");
assert.deepEqual(element("list").children.map(child => child.dataset.parked), ["s", "t"], "rows with a wake show as parked");
waitingOn = true;
render({ ...blank, scheduled: [waiting(), byTime] });
assert.deepEqual(waitChips(), ["scheduled", "waiting"], "turning waiting back on brings its groups back after working");
assert.deepEqual(chips().map(chip => chip.dataset.state).slice(0, 5), ["relay", "working", "scheduled", "waiting", "parked"]);
console.log("ok   the wait groups come from the plugin and go away when waiting is off");

const sheet = readFileSync(new URL("../design.css", import.meta.url), "utf8");
const rootStyles = sheet.match(/:root\s*\{([^}]*)\}/)![1];
const tokens = Object.fromEntries([...rootStyles.matchAll(/--([\w-]+): ([^;]+);/g)].map(match => [match[1], match[2].trim()]));
function hex(token: string): string {
  const value = tokens[token];
  assert.ok(value, `token exists: --${token}`);
  const named = value.match(/^var\(--([\w-]+)\)$/);
  return named ? hex(named[1]) : value;
}
function rgb(hex: string): number[] { return [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255); }
function luminance(rgb: number[]): number {
  return rgb.reduce((sum, value, i) => sum + [.2126, .7152, .0722][i] * (value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4), 0);
}
function contrast(text: number[], background: number[]): number {
  const [low, high] = [luminance(text), luminance(background)].sort((a, b) => a - b);
  return (high + .05) / (low + .05);
}
function rule(selector: string): string {
  const found = [...(page + sheet).matchAll(/([^{}]+)\{([^{}]*)\}/g)].find(match => match[1].trim() === selector);
  assert.ok(found, `CSS rule exists: ${selector}`);
  return found[2];
}
assert.match(rule("time.age:is(:hover, :focus)::after, .status-icon:hover::after"), /content:\s*attr\(aria-label\)/);
assert.match(rule(".meta"), /flex-wrap:\s*wrap/);
assert.match(rule(".meta > *"), /overflow-wrap:\s*anywhere/);
assert.match(rule(".what"), /min-width:\s*0/);
assert.match(rule(".meta .repo, .meta .full, .meta .rig, .meta .tree"), /color:\s*var\(--dim\)/);
assert.match(rule("*"), /box-sizing:\s*border-box/);
assert.match(rule(".field"), /font:\s*inherit/);
assert.match(rule(".panel .item[data-on]"), /--dim:\s*var\(--fg\)/);
assert.match(rule(".row:hover, .part:hover"), /background:\s*var\(--over\)/);
for (const selector of [".row[data-on]", ".panel .item[data-on]"]) {
  assert.match(rule(selector), /background:\s*var\(--pick\)/);
  assert.match(rule(selector), /box-shadow:\s*var\(--pick-ring\)/);
}
for (const selector of [".plate", ".row[data-screen], .part[data-on]"]) {
  assert.match(rule(selector), /background:\s*var\(--pick\)/);
  assert.match(rule(selector), /box-shadow:\s*var\(--current-edge\)/);
}
for (const selector of [".plate:hover", ".row[data-screen]:hover, .part[data-on]:hover"]) {
  assert.match(rule(selector), /background:\s*var\(--current-hover\)/);
}

function blended(token: string, ground: string): number[] {
  const match = tokens[token].match(/var\(--([\w-]+)\)\s+(\d+)%/);
  assert.ok(match);
  const alpha = Number(match[2]) / 100;
  const base = rgb(hex(ground));
  return rgb(hex(match[1])).map((channel, i) => channel * alpha + base[i] * (1 - alpha));
}

const lifted = rule(".row:hover, .row[data-on], .row[data-screen], .part:hover, .part[data-on]").match(/--dim:\s*var\(--([\w-]+)\)/);
assert.ok(lifted);
for (const ground of ["pane", "surface"]) {
  for (const state of ["base", "over", "pick", "current-hover"]) {
    const background = state === "base" ? rgb(hex(ground)) : blended(state, ground);
    for (const text of ["title", "fg", state === "base" ? "dim" : lifted[1]]) {
      const ratio = contrast(rgb(hex(text)), background);
      assert.ok(ratio >= 4.5, `${text} on ${ground} ${state}: contrast ${ratio.toFixed(2)} meets 4.5:1`);
    }
  }
}
assert.ok(contrast(rgb(hex("fg")), rgb(hex("hover"))) >= 4.5, "keycap contrast meets 4.5:1");
assert.ok(contrast(rgb(hex("deep")), rgb(hex("accent"))) >= 4.5, "selected keycap contrast meets 4.5:1");
console.log("ok   readable labels and distinct hover, keyboard and open-document cues on panes and cards");

active = element("list");
activity({ id: "one", title: "Cleaning up worktree", state: "running", target: "passe / one", detail: "Reading" });
assert.equal(active, element("list"));
activityHost.scrollTop = 80;
activity({ id: "one", title: "Cleaning up worktree", state: "running", target: "passe / one", detail: "Removing" });
assert.equal(activityHost.scrollTop, 80);
assert.equal(activityHost.querySelectorAll("article").length, 1);
assert.match(activityHost.textContent, /Removing/);
activity({ id: "two", title: "Worktree kept", state: "attention", detail: "<script>unsafe</script>" });
assert.match(activityHost.html(), /&lt;script&gt;unsafe&lt;\/script&gt;/);
control("history").click();
control("attention").click();
assert.equal(activityHost.querySelectorAll("article").length, 1);
assert.match(activityHost.textContent, /Worktree kept/);
control("clear").click();
assert.match(activityHost.textContent, /Worktree kept/);
control("dismiss:two").click();
assert.match(activityHost.textContent, /nothing here yet/);
control("recent").click();
assert.equal(activityHost.querySelectorAll("article").length, 2);
control("clear").click();
assert.equal(activityHost.querySelectorAll("article").length, 1);
control("history").click();
activity({ id: "one", title: "Worktree removed", state: "success" });
control("dismiss:one").focus();
activity({ id: "three", title: "Other action", state: "success" });
assert.equal(active?.dataset.activityControl, "dismiss:one");
control("history").click();
control("clear").click();
assert.equal(countOf("activity-tab"), "");
say("Session parked");
assert.match(activityHost.textContent, /Session parked/);
assert.equal(countOf("activity-tab"), "1");
control("clear").click();
assert.ok(!activityHost.hasAttribute("data-hidden"));
console.log("ok Activity updates in place, preserves focus, escapes text, filters attention, counts live cards on its tab and retains failures until dismissed");

const inboxHost = element("inbox");
inboxItems([{ id: "20261028-120000-aaaaaaaa", issue: { label: "PROJ-1234", url: "https://example.atlassian.net/browse/PROJ-1234" }, text: "PROJ-1234 look at the feed\nhttps://example.atlassian.net/browse/PROJ-1234", addedAt: now }]);
assert.equal(countOf("inbox-tab"), "1");
assert.ok(inboxHost.hasAttribute("data-hidden"));
element("inbox-tab").click();
assert.ok(!inboxHost.hasAttribute("data-hidden"));
assert.ok(activityHost.hasAttribute("data-hidden"));
assert.equal(element("inbox-tab").getAttribute("aria-selected"), "true");
activity({ id: "four", title: "Arrived while on the inbox", state: "running" });
assert.ok(activityHost.hasAttribute("data-hidden"));
inboxHost.querySelector(".inbox-row")!.querySelector(".what")!.click();
inboxHost.querySelector(".inbox-ticket")!.click();
inboxHost.querySelector(".inbox-add")!.click();
assert.deepEqual(actions.splice(-3), ["inbox:20261028-120000-aaaaaaaa", "inboxTicket:20261028-120000-aaaaaaaa", "inbox:new"]);
element("activity-tab").click();
assert.ok(!activityHost.hasAttribute("data-hidden"));
assert.ok(inboxHost.hasAttribute("data-hidden"));
console.log("ok the left column switches between Activity and Inbox on a click, new activity leaves the tab alone, an inbox title opens the ⌘I card and its key opens the ticket");

const doneHost = element("done");
doneItems(null);
assert.ok(element("done-tab").hasAttribute("data-hidden"));
doneItems([{ id: "20261029-100000-aaaaaaaa", name: "passe: dark mode", link: { label: "report", url: "https://example.invalid/report" }, task: "t1", doneAt: Date.now() }]);
assert.ok(!element("done-tab").hasAttribute("data-hidden"));
assert.equal(countOf("done-tab"), "1");
assert.ok(doneHost.hasAttribute("data-hidden"));
element("done-tab").click();
assert.ok(!doneHost.hasAttribute("data-hidden"));
assert.ok(activityHost.hasAttribute("data-hidden") && inboxHost.hasAttribute("data-hidden"));
doneHost.querySelector(".done-row")!.querySelector(".what")!.click();
doneHost.querySelector(".done-link")!.click();
assert.deepEqual(actions.splice(-2), ["done:20261029-100000-aaaaaaaa", "doneLink:20261029-100000-aaaaaaaa"]);
doneItems(null);
assert.ok(!activityHost.hasAttribute("data-hidden"));
assert.ok(element("done-tab").hasAttribute("data-hidden"));
assert.ok(doneHost.hasAttribute("data-hidden"));
console.log("ok the Done tab counts today's rows, opens a task from its name and a ticket from its key");

const snapshot = process.argv.indexOf("--snapshot");
if (snapshot >= 0) {
  draw(
    session({ sessionId: "needs", bucket: "needsYou", detail: "request · Choose the line-row layout", context: 64_000, pr: crowded.pr, model: crowded.model, effort: crowded.effort }),
    session({ sessionId: "idle", agent: "claude", worktree: "fix-log-row-switching", since: now - 720_000, context: 42_000, model: "claude-opus-5-5", effort: crowded.effort }),
    session({ sessionId: "named", agent: "claude", named: "the flaky test hunt", worktree: "proj-6308-refund-fix", repo: "billing", since: now - 300_000, context: 31_000, model: "claude-fable-5-2", effort: crowded.effort, detail: "in a shell call", bucket: "working", status: "shell" }),
    crowded,
  );
  body.style.width = "380px";
  writeFileSync(process.argv[snapshot + 1], page.replace(/<body>[\s\S]*<\/body>/, body.html()));
}
console.log("\nall ok");

function press(key: string, more: Record<string, boolean> = {}) {
  const event = { key, repeat: false, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, defaultPrevented: false, ...more,
    preventDefault() { event.defaultPrevented = true; }, stopPropagation() {} };
  for (const listener of keydowns) listener(event);
  return event;
}
const parkedOne: Parked = { key: "p", cwd: "/fixture", mode: "park", agent: "pi", worktree: "a-parked-task", sessionId: "parked", pid: 2, askedAt: now };
const everything: Line = {
  sessions: [
    session({ sessionId: "asks", bucket: "needsYou", detail: "request · Pick one", request: { onScreen: true } }),
    session({ sessionId: "prompts", bucket: "needsYou", detail: "prompt up in its pane" }),
    session({ sessionId: "busy", bucket: "working", detail: "mid-turn" }),
    session({ sessionId: "rests" }),
  ],
  expos: [session({ sessionId: "expo", worktree: "expo-1", detail: "routing" })],
  gone: [{ sessionId: "gone", agent: "pi", cwd: "/fixture", name: "fixture", worktree: "a-gone-task", status: "busy", seenAt: now - 60_000 }],
  scheduled: [waiting(), byTime], parked: [parkedOne], scannedAt: now,
};
const withButton = { ...everything, lineButtons: [{ id: "sample", label: "Do it", group: "working" as const }] };
const workingChip = chips().find(chip => chip.dataset.state === "working")!;
const idleChip = chips().find(chip => chip.dataset.state === "idle")!;
function rightClick(chip: Element) {
  const event = { clientX: 20, clientY: 40, preventDefault() {}, stopPropagation() {} };
  for (const listener of chip.listeners.get("contextmenu") ?? []) listener(event);
}
render(withButton);
workingChip.click();
assert.doesNotMatch(body.textContent, /Do it/);
idleChip.click();
rightClick(idleChip);
assert.deepEqual(actions.splice(0), []);
rightClick(workingChip);
assert.equal(picked(), "idle");
assert.equal(workingChip.getAttribute("aria-haspopup"), "menu");
assert.deepEqual(actions.splice(0), ["groupMenuOpened"]);
press("Escape");
assert.deepEqual(actions.splice(0), ["menuClosed"]);
rightClick(workingChip);
const groupAction = body.find("item")!;
assert.equal(groupAction.textContent, "Do it");
groupAction.click();
groupAction.click();
assert.deepEqual(actions.splice(0), ["groupMenuOpened", "menuClosed", "button:sample:working"]);
await new Promise(resolve => setImmediate(resolve));
for (const unavailable of [{ ...withButton, readAge: 7000 }, { ...withButton, readProblem: "failed" },
  { ...withButton, loading: true }, { ...withButton, sessions: [] }, everything]) {
  render(withButton);
  rightClick(workingChip);
  render(unavailable);
  assert.equal(workingChip.hasAttribute("aria-haspopup"), false);
  rightClick(workingChip);
  assert.doesNotMatch(body.textContent, /Do it/);
  assert.deepEqual(actions.splice(0), ["groupMenuOpened", "menuClosed"]);
}

const listed = () => element("list").children.map(child => child.dataset.session ?? child.dataset.parked ?? child.className);
pick("working");
render(everything);
assert.deepEqual(options(), ["relay 1", "working 1", "scheduled 1", "waiting 1", "parked 1", "prompt up 1", "idle 1", "expos 1", "lost 1"], "relay has a chip of its own, working counts only working, and an empty state gets no chip");
assert.equal(picked(), "working", "a relay coming on screen leaves the chip alone");
pick("relay");
assert.deepEqual(listed(), ["asks"], "the chip names the state, so its rows carry no heading");
pick("working");
assert.deepEqual(listed(), ["busy"], "relay rows show only under their own chip");
render(everything);
assert.equal(picked(), "working", "a relay that stays on screen does not switch again");
pick("promptUp");
assert.deepEqual(listed(), ["prompts"], "a session with its prompt up shows only under prompt up");
pick("expos");
assert.deepEqual(listed(), ["expo"], "expos show, unfolded, only when picked");
pick("noWindow");
assert.equal(options().includes("no window 0"), true, "the picked chip stays even when empty");
assert.equal(element("list").hasAttribute("data-hidden"), true);
assert.equal(element("empty").textContent, "nothing without a window");
pick("promptUp");
render({ ...everything, sessions: everything.sessions.filter(one => one.sessionId !== "prompts") });
assert.equal(picked(), "promptUp", "a state that empties stays shown until another is picked");
assert.equal(options().includes("prompt up 0"), true, "and keeps its chip while picked");
assert.equal(options().includes("no window 0"), false, "an empty chip that is not picked goes");
pick("idle");
const another = session({ sessionId: "asks-too", bucket: "needsYou", detail: "request · Which one", request: { onScreen: false } });
render({ ...everything, sessions: [...everything.sessions, another] });
assert.equal(picked(), "idle", "a relay queued behind the one on screen does not switch");
const offScreen = (one: Session) => one.request ? { ...one, request: { ...one.request, onScreen: false } } : one;
render({ ...everything, sessions: [...everything.sessions.map(offScreen), another] });
assert.equal(picked(), "idle", "a relay leaving the screen does not switch while another is still waiting");
render({ ...everything, sessions: [...everything.sessions.map(offScreen), { ...another, request: { onScreen: true } }] });
assert.equal(picked(), "idle", "a relay coming on screen after none was does not switch either");
render({ sessions: [], gone: [], scheduled: [], parked: [], scannedAt: now });
assert.deepEqual(options(), ["idle 0"], "with every state empty, the picked chip stays");
pick("relay");
render({ ...everything, sessions: everything.sessions.filter(one => !one.request) });
assert.equal(picked(), "working", "when the last relay goes while the relay chip is picked, the first chip with sessions is picked");
console.log("ok   the chips count every state, give relays a chip of their own, stay put when a relay comes on screen and leave relay when the last goes");

const strip = () => element("screen");
const rows = () => element("list").children.filter(child => child.className === "row");
const plate = () => strip().children.find(child => child.className === "plate");
const showing = (onScreen: NonNullable<Line["onScreen"]>) => ({ onScreen, sender: lineSender(onScreen) });
const pickOne = showing({ document: "pick-one", task: "/w/passe/pick", sessionId: "asks" });
const asks = session({
  ...crowded, sessionId: "asks", named: "Pick one", bucket: "needsYou", since: now - 120_000,
  request: { document: "pick-one", onScreen: true }, detail: "request · pick-one",
  workflow: { name: "release", phase: "review", status: "running", why: "Review the changes" },
});
const twoRelays = { ...everything, sessions: [another, asks, ...everything.sessions.slice(1)] };
pick("idle");
render({ ...twoRelays, onScreen: pickOne.onScreen });
assert.equal(strip().hasAttribute("data-hidden"), true, "without a sender plugin there is no plate");
render({ ...twoRelays, ...pickOne });
assert.equal(strip().hasAttribute("data-hidden"), false);
assert.equal(plate()!.dataset.session, "asks");
assert.equal(plate()!.find("what")!.textContent, "Pick one");
assert.equal(plate()!.find("showing")!.textContent, "showing pick-one");
assert.equal(plate()!.find("detail")!.textContent, "release · review");
assert.equal(plate()!.find("words")!.textContent, "Review the changes");
assert.doesNotMatch(plate()!.textContent, /request · pick-one/, "the same document isn't named twice");
const senderMeta = plate()!.find("meta")!.children.map(child => child.textContent);
assert.deepEqual(senderMeta, [asks.repo, asks.worktree, "#123", asks.ticket!.key, "150k", "gpt-5.4 High", "first"]);
assert.deepEqual(listed(), ["rests"], "the filter still applies to the rows below the plate");
plate()!.find("pr")!.click();
plate()!.find("ticket")!.click();
plate()!.click();
assert.deepEqual(actions.splice(0), ["url:https://example.test/pull/123", "url:https://example.atlassian.net/browse/PROJ-6378", "focus:fixture-pane"]);
pick("relay");
assert.deepEqual(listed(), ["asks", "asks-too"], "the relay on screen goes to the top");
assert.equal(strip().hasAttribute("data-hidden"), true);
assert.equal(strip().children.length, 0, "there is no duplicate above the group");
assert.deepEqual(rows().map(one => one.hasAttribute("data-screen")), [true, false]);
assert.deepEqual(rows()[0].find("meta")!.children.map(child => child.textContent), senderMeta);
pick("working", { shiftKey: true });
assert.deepEqual(listed(), ["asks", "asks-too", "busy"]);
assert.equal(plate(), undefined, "including Relay with another group still highlights its row");
render({ ...twoRelays, ...showing({ sessionId: "asks-too" }) });
assert.deepEqual(listed(), ["asks-too", "asks", "busy"], "the next relay on screen takes the top");
keys(true);
render({ ...twoRelays, ...pickOne });
assert.deepEqual(listed(), ["asks-too", "asks", "busy"], "rows hold still during keyboard navigation");
assert.deepEqual(rows().map(one => one.hasAttribute("data-screen")), [false, true, false]);
assert.equal(rows()[1].find("digit")!.textContent, "2");
render({ ...everything, ...pickOne });
assert.equal(rows()[0].hasAttribute("data-ended"), true);
assert.deepEqual(rows().map(one => one.hasAttribute("data-screen")), [false, true, false], "a frozen ended row loses its highlight");
keys(false);
render({ ...everything, onScreen: pickOne.onScreen });
assert.equal(plate(), undefined);
assert.equal(rows().some(one => one.hasAttribute("data-screen")), false, "removing the plugin clears the highlight");
pick("working");
render({ ...everything, ...showing({ document: "20261124-150000-asks", card: "done", sessionId: "asks" }) });
assert.equal(plate()!.find("showing")!.textContent, "showing the done card", "a done card is named as one, not by its file");
const expo = session({ sessionId: "expo", expo: { dir: "/tasks/routing", task: "Route this task", unrouted: false } });
render({ ...everything, expos: [expo], ...showing({ document: "routing", sessionId: "expo" }) });
assert.equal(plate()!.dataset.session, "expo");
assert.equal(plate()!.find("what")!.textContent, "Route this task");
assert.equal(plate()!.find("what")!.title, "/tasks/routing");
render({ ...everything, ...showing({ document: "lost-one", task: "/w/passe/lost-one" }) });
assert.equal(plate()!.hasAttribute("data-unknown"), true);
assert.equal(plate()!.find("what")!.textContent, "an unknown session", "a document with no known sender says so");
assert.equal(plate()!.find("showing")!.textContent, "showing lost-one from lost-one");
render(everything);
assert.equal(strip().hasAttribute("data-hidden"), true, "with nothing on screen the plate goes");
assert.equal(strip().children.length, 0);
render({ ...everything, ...pickOne, loading: true });
assert.equal(strip().hasAttribute("data-hidden"), true, "while loading the plate stays hidden");
console.log("ok   the plate names the session the document on screen comes from, or says it is unknown");

const noted = { ...parkedOne, repo: "passe", note: "Check the release." };
const mixed = { ...blank, sessions: [session()], parked: [noted] };
pick("parked");
render(mixed);
assert.equal(element("list").find("parked-state"), undefined);
pick("idle", { shiftKey: true });
assert.deepEqual(element("list").find("parked")!.find("meta")!.children.map(child => child.textContent), ["passe", "parked"]);
render({ ...mixed, lineFilters: [] });
assert.equal(element("list").find("parked-state")!.textContent, "parked", "unfiltered lists identify a parked note");
render({ ...mixed, parked: [parkedOne], lineFilters: [] });
assert.equal(element("list").find("parked-state"), undefined, "the missing-note message already says parked");

const filtered = {
  ...blank,
  sessions: Array.from({ length: 3 }, (_, i) => session({ sessionId: `work-${i}`, bucket: "working" })),
  parked: Array.from({ length: 97 }, (_, i) => ({ ...noted, key: `park-${i}` })),
};
render(filtered);
pick("working");
keys(true);
created = [];
render(filtered);
assert.equal(created.filter(el => el.className.split(" ").includes("row")).length, 3, "a keyed refresh only builds the three displayed rows, once each");
created = undefined;
assert.deepEqual(listed(), ["work-0", "work-1", "work-2"]);
keys(false);

const ids = Array.from({ length: 10 }, (_, at) => `s${at + 1}`);
pick("idle");
render({ sessions: ids.map(id => session({ sessionId: id })), gone: [], scheduled: [], parked: [parkedOne], scannedAt: now });
const digits = () => element("list").querySelectorAll(".digit").map(digit => digit.textContent);
const chipKeys = () => Object.fromEntries(
  chips()
    .filter(chip => !chip.hasAttribute("data-hidden"))
    .map(chip => [chip.dataset.state, chip.querySelector(".chip-key")?.textContent] as const)
    .filter((entry): entry is [string, string] => Boolean(entry[1])),
);
assert.deepEqual(digits(), [], "no numbers before line navigation is active");
assert.deepEqual(chipKeys(), {}, "no group letters before line navigation is active");
assert.equal(press("2").defaultPrevented, false, "a digit is nobody's before line navigation is active");
assert.deepEqual(actions.splice(0), []);
keys(true);
assert.equal(element("line").hasAttribute("data-keyed"), true);
assert.deepEqual(chipKeys(), { parked: "p", idle: "i" }, "visible chips claim their first unused letters");
assert.deepEqual(digits(), ["1", "2", "3", "4", "5", "6", "7", "8", "9", "a"], "only the rows shown are numbered");
press("1");
await new Promise(resolve => setImmediate(resolve));
press("p");
assert.deepEqual(actions.splice(0), ["menu:s1", "menuClosed", "park:s1"], "parking closes the row menu without releasing the line");
press("a");
assert.deepEqual(actions.splice(0), ["menu:s10"], "after 9 the rows go on in unused letters");
await new Promise(resolve => setTimeout(resolve, 0));
actions.splice(0);
press("2");
assert.deepEqual(actions.splice(0), ["menu:s2"]);
await new Promise(resolve => setTimeout(resolve, 0));
assert.deepEqual(actions.splice(0), ["menuClosed"], "a row with no actions closes its menu");
press("Escape");
assert.deepEqual(actions.splice(0), ["release"]);
press("1", { metaKey: true });
assert.deepEqual(actions.splice(0), [], "⌘1 is not 1");
assert.equal(press("ArrowLeft").defaultPrevented, false, "← no longer steps between states");
assert.equal(press("ArrowRight").defaultPrevented, false, "→ no longer steps between states");
assert.equal(picked(), "idle");

render({
  sessions: [
    session({ sessionId: "s1", bucket: "working", detail: "mid-turn" }),
    ...ids.slice(2).map(id => session({ sessionId: id })),
    session({ sessionId: "late" }),
    session({ sessionId: "asks", bucket: "needsYou", detail: "request · Pick one", request: { onScreen: true } }),
  ],
  gone: [], scheduled: [byTime], parked: [parkedOne], scannedAt: now,
});
assert.deepEqual(rows().map(row => row.dataset.session ?? "ended"), [...ids.slice(0, 1), "ended", ...ids.slice(2), "late"],
  "while line navigation holds the keys, rows keep their places, new ones join at the foot, and a relay coming on screen does not switch chips");
assert.equal(rows()[0].style.color, "var(--working)", "a row that changed state stays put, in its new colour");
assert.equal(rows()[1].hasAttribute("data-ended"), true);
assert.deepEqual(chipKeys(), { relay: "r", working: "w", scheduled: "s", parked: "p", idle: "i" });
assert.deepEqual(digits(), ["1", "2", "3", "4", "5", "6", "7", "8", "9", "a", "b"]);
press("2");
assert.deepEqual(actions.splice(0), [], "an ended row keeps its key but opens nothing");

press("p");
assert.equal(picked(), "parked", "pressing a group letter switches straight to that state");
assert.equal(element("line").hasAttribute("data-keyed"), true, "switching groups keeps line navigation active");
assert.deepEqual(listed(), ["p"]);
assert.deepEqual(digits(), ["1"]);
press("1");
await new Promise(resolve => setImmediate(resolve));
assert.match(body.textContent, /wWake now/, "row 1 is the parked one, and its menu wears letters");
press("Escape");
assert.deepEqual(actions.splice(0), ["menuClosed"], "the first Escape only closes the menu");
press("r");
assert.equal(picked(), "relay");
press("s");
assert.equal(picked(), "scheduled");
press("1");
await new Promise(resolve => setImmediate(resolve));
press("p");
assert.deepEqual(actions.splice(0), ["menuClosed", `parkScheduled:${byTime.key}`], "parking a scheduled session also keeps the line");
press("w");
assert.equal(picked(), "working");
assert.equal(press("0").defaultPrevented, false, "0 is nobody's");
pick("idle");
keys(false);
assert.deepEqual(digits(), []);
assert.deepEqual(chipKeys(), {});
assert.equal(element("line").hasAttribute("data-keyed"), false);
assert.equal(picked(), "idle", "letting go of the keys does not switch to relay");
assert.deepEqual(listed(), ids.slice(2).concat("late"), "letting go of the keys sorts and filters again");
console.log("ok   line navigation delegates chip/row keys and presses to the plugin, drops arrow stepping, holds rows in place, and releases on Escape");

const phaseFilter: FilterSpec = { field: "workflow.phase", label: "Phase", foldable: true };
const review = { name: "release", phase: "review", status: "running" };
const faceted = {
  ...blank, lineFilters: [...groupFilters, phaseFilter],
  sessions: [session({ sessionId: "review", workflow: review }), session({ sessionId: "unassigned" })],
  parked: [{ ...parkedOne, workflow: review }],
};
render(faceted);
pick("idle");
const [groupSwitch, phaseSwitch] = element("filter-bar").querySelector(".filter-fields")!.querySelectorAll(".state-chip");
assert.deepEqual([groupSwitch.textContent, phaseSwitch.textContent], ["Group", "Phase"]);
assert.equal(groupSwitch.getAttribute("aria-pressed"), "true");
assert.equal(phaseSwitch.getAttribute("aria-pressed"), "false");
const picker = element("filter-bar").querySelector(".filter-choices")!;
assert.ok(picker.hasAttribute("data-hidden"));
const all = element("filter-bar").querySelector(".filter-all")!;
assert.equal(all.textContent, "all 3", "All counts each row once");
assert.equal(all.getAttribute("aria-pressed"), "false");
all.click();
assert.equal(all.getAttribute("aria-pressed"), "true");
assert.equal(picked(), undefined, "All clears the chosen groups");
assert.deepEqual(listed().sort(), [parkedOne.key, "review", "unassigned"].sort(), "All shows every row");
render(faceted);
assert.equal(all.getAttribute("aria-pressed"), "true", "All survives a refresh");
pick("idle");
assert.equal(all.getAttribute("aria-pressed"), "false");
phaseSwitch.click();
assert.equal(picker.hasAttribute("data-hidden"), false);
assert.equal(groupSwitch.getAttribute("aria-pressed"), "false", "clicking Phase replaces Group");
const phaseChip = (label: string) => picker.querySelectorAll(".state-chip").find(chip => chip.textContent === label)!;
const reviewChoice = phaseChip("review 2");
assert.equal(reviewChoice.getAttribute("aria-pressed"), "true");
assert.deepEqual(listed(), [parkedOne.key, "review"]);
all.click();
assert.equal(reviewChoice.getAttribute("aria-pressed"), "false", "All clears the chosen phase");
assert.deepEqual(listed().sort(), [parkedOne.key, "review", "unassigned"].sort());
reviewChoice.click();
const shift = { shiftKey: true };
groupSwitch.click(shift);
assert.equal(phaseSwitch.getAttribute("aria-pressed"), "true");
assert.equal(groupSwitch.getAttribute("aria-pressed"), "true");
assert.equal(phaseChip("review 1"), reviewChoice);
assert.deepEqual(listed(), ["review"], "selected fields intersect");
phaseChip("No phase 1").click(shift);
assert.equal(reviewChoice.getAttribute("aria-pressed"), "true");
assert.equal(phaseChip("No phase 1").getAttribute("aria-pressed"), "true");
assert.deepEqual(listed(), ["review", "unassigned"], "values in one field are alternatives");
reviewChoice.click(shift);
assert.deepEqual(listed(), ["unassigned"]);
phaseChip("No phase 1").click(shift);
render(faceted);
assert.equal(phaseChip("No phase 1").getAttribute("aria-pressed"), "false");
assert.equal(reviewChoice.getAttribute("aria-pressed"), "false");
assert.deepEqual(listed(), ["review", "unassigned"], "clearing the last value removes the restriction and survives refresh");
reviewChoice.click();
phaseChip("No phase 1").click();
assert.deepEqual(listed(), ["unassigned"], "No phase replaces review; it is not an additional selection");
assert.equal(reviewChoice.getAttribute("aria-pressed"), "false");
reviewChoice.click();
keys(true);
pick("parked", shift);
render(faceted);
assert.equal(idleChip.getAttribute("aria-pressed"), "true");
assert.deepEqual(listed(), [parkedOne.key, "review"], "selected groups keep the Line order and still respect Phase");
assert.equal(phaseChip("review 2"), reviewChoice);
press("i");
assert.deepEqual(listed(), ["review"], "a group shortcut chooses only its group");
pick("parked", shift);
pick("idle", shift);
assert.deepEqual(listed(), [parkedOne.key]);
pick("parked", shift);
assert.deepEqual(listed(), [parkedOne.key, "review"], "no selected group leaves Phase as the only restriction");
pick("parked");
pick("idle", shift);
pick("idle");
assert.deepEqual(listed(), ["review"], "clicking a selected group makes it the only group");
phaseSwitch.click();
assert.deepEqual(listed(), [parkedOne.key, "review"], "clicking a selected field makes it the only field");
assert.deepEqual(chipKeys(), {}, "hidden groups claim no keys");
phaseSwitch.click(shift);
assert.deepEqual(listed().sort(), [parkedOne.key, "review", "unassigned"].sort(), "switching both off restores the flat Line");
render(faceted);
assert.equal(groupSwitch.getAttribute("aria-pressed"), "false", "refresh does not turn Group back on");
assert.equal(phaseChip("review 2"), reviewChoice, "refresh preserves the choice button");
groupSwitch.click();
assert.equal(picked(), "idle");
keys(false);
pick("parked");
phaseSwitch.click(shift);
assert.equal(reviewChoice.getAttribute("aria-pressed"), "true");
assert.deepEqual(listed(), [parkedOne.key], "phase uses structured workflow data on parked rows too");
render({ ...faceted, parked: [parkedOne] });
assert.deepEqual(listed(), []);
assert.equal(phaseChip("review 0"), reviewChoice, "a selection remains visible at zero matches");
phaseSwitch.click(shift);
assert.deepEqual(listed(), [parkedOne.key]);
render({ ...faceted, lineFilters: [] });
assert.ok(element("filter-bar").hasAttribute("data-hidden"));
assert.deepEqual(listed().sort(), [parkedOne.key, "review", "unassigned"].sort(), "without a plugin no rows are filtered out");
