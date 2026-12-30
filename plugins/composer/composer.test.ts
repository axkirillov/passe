import assert from "node:assert/strict";
import { fixtureCatalog } from "../../src/fixture-catalog.ts";
import { models, effortLabel, defaultPick } from "../../src/models.ts";
import composerSchema from "./settings.schema.json" with { type: "json" };

class Element {
  children: Element[] = [];
  attrs = new Map<string, string>();
  handlers = new Map<string, ((event: Record<string, unknown>) => void)[]>();
  dataset: Record<string, string> = {};
  style: Record<string, string> = {};
  type = "";
  value = "";
  selectionStart = 0;
  setSelectionRange(at: number) { this.selectionStart = at; }
  scrollIntoView() {}
  scrollHeight = 42;
  text = "";
  set textContent(value: string) { this.text = value; this.children = []; }
  get textContent() { return this.text; }
  className = "";
  readOnly = false;
  disabled = false;
  parentElement: Element | null = null;
  append(...nodes: Element[]) { this.children.push(...nodes); }
  hasAttribute(key: string) { return this.attrs.has(key); }
  replaceChildren(...nodes: (Element | string)[]) { this.text = ""; this.children = nodes.map(node => typeof node === "string" ? Object.assign(new Element(), { text: node }) : node); }
  get label(): string { return this.children.length ? this.children.filter(child => child.className !== "mark").map(child => child.label).join("") : this.text; }
  setAttribute(key: string, value: string) { this.attrs.set(key, value); }
  removeAttribute(key: string) { this.attrs.delete(key); }
  toggleAttribute(key: string, force: boolean) { if (force) this.attrs.set(key, ""); else this.attrs.delete(key); }
  addEventListener(key: string, fn: (event: Record<string, unknown>) => void) { this.handlers.set(key, [...(this.handlers.get(key) ?? []), fn]); }
  dispatch(key: string, event: Record<string, unknown> = {}) { for (const fn of this.handlers.get(key) ?? []) fn(event); }
  click() { this.dispatch("click", { stopPropagation() {} }); }
  focus() { focused = this; }
  contains(other: unknown) { return other === this; }
  querySelectorAll() { return this.children; }
}
let focused: Element | undefined;
const page = new Element();
const fixes: unknown[] = [];
const ids = new Map<string, Element>();
for (const id of ["text", "trouble", "fix", "scrim", "discard", "card", "how-pick", "how-mark", "start", "picker", "how-name", "how-detail", "query", "list", "models", "label", "total", "inbox", "pictures"]) ids.set(id, new Element());
const get = (id: string) => ids.get(id)!;
const hint = (keys: string) => {
  const span = new Element();
  const kbd = Object.assign(new Element(), { dataset: { keys }, parentElement: span });
  span.append(kbd);
  return kbd;
};
const hints = { start: hint("start"), move: hint("up down"), cancel: hint("cancel") };
const calls: unknown[][] = [];
let open: (value: unknown) => void;
let openKeys: Record<string, string[]> = composerSchema.properties.keys.default;
let warned: (value: boolean) => void;
let cancel = 0;
let openedModels = 0;
let result: { ok: boolean; why?: string } = { ok: true };
const inboxCalls: unknown[][] = [];
let inboxItems: (items: unknown[]) => void;
const asked: string[] = [];
let ticketAnswer: string | null = null;
let ticketInstant: string | null = null;
let slackAnswer: string | null = null;
let gate: Promise<void> | null = null;
Object.assign(globalThis, {
  HTMLElement: Element,
  MutationObserver: class { observe() {} },
  document: { getElementById: get, createElement: () => new Element(), createElementNS: () => new Element(), querySelectorAll: () => Object.values(hints), addEventListener: (key: string, fn: (event: Record<string, unknown>) => void) => page.addEventListener(key, fn) },
  passe: { task: {
    onOpen: (fn: typeof open) => { open = (value) => fn({ keys: openKeys, mac: true, ...(value as object) }); },
    onWarned: (fn: typeof warned) => { warned = fn; },
    start: async (...args: unknown[]) => { calls.push(args); return result; },
    cancel: () => { cancel++; },
    openModels: () => { openedModels++; },
    suggestWorkflow: async (text: string) => {
      asked.push(text);
      if (gate) await gate;
      return /^\s*(?:https:\/\/\S+\/browse\/)?PROJ-\d+\b/.test(text) ? ticketAnswer : /slack\.com\/archives\//.test(text) ? slackAnswer : null;
    },
    instantWorkflow: async (text: string) =>
      /^\s*(?:https:\/\/\S+\/browse\/)?PROJ-\d+\b/.test(text) ? ticketInstant : null,
  }, inbox: {
    onItems: (fn: typeof inboxItems) => { inboxItems = fn; },
    add: async (...args: unknown[]) => { inboxCalls.push(["add", ...args]); return { ok: true }; },
    edit: async (...args: unknown[]) => { inboxCalls.push(["edit", ...args]); return { ok: true }; },
    remove: async (...args: unknown[]) => { inboxCalls.push(["remove", ...args]); return { ok: true }; },
    dirty: () => {},
  }, errors: { act: (problem: unknown) => { fixes.push(problem); }, action: () => Promise.resolve({ label: "fix", key: "f" }) } },
});
await import("./composer.ts");
const workflows = [{ name: "default", phases: [{ name: "research" }, { name: "implement" }] }];
const reset = () => open!({ choice: { model: "opus", effort: "medium" }, workflows, catalog: fixtureCatalog, trouble: null });
const press = (key: string, extra: Record<string, unknown> = {}) => get("text").dispatch("keydown", { key, code: key, preventDefault() {}, ...extra });
const say = (text: string) => { for (const key of text) press(key); };
const flush = () => new Promise(resolve => setImmediate(resolve));
const step = () => get("card").attrs.get("data-step");
const rows = () => get("list").children.filter(child => child.className === "row");
const separators = () => get("list").children.filter(child => child.className === "sep").length;
const nameIn = (row: Element) => row.children[1]!.label;
const hitsIn = (row: Element) => row.children.flatMap(part => part.children).filter(part => part.className === "hit").map(part => part.text);
const current = () => rows().filter(row => row.attrs.has("data-current")).map(nameIn);
const names = () => rows().map(nameIn);
const effortIn = (row: Element) => row.children[2]!;
const rowOf = (key: string, value: string) => rows().find(row => row.dataset[key] === value)!;
const lit = () => nameIn(rows().find(row => row.attrs.has("data-on"))!);
const how = () => [get("how-name").text, get("how-detail").text];

reset();
assert.equal(step(), "write");
assert.deepEqual(names(), ["default", "Opus 5.5", "Fable 5.2", "Astra", "6.2 Sol"]);
assert.equal(separators(), 1);
assert.deepEqual(current(), ["Opus 5.5"]);
assert.deepEqual(how(), ["Opus 5.5", "Medium"]);
assert.equal(effortIn(rowOf("model", "opus")).text, "Medium");
assert.equal(rows()[0]!.children[2]!.text, "research → implement");
get("text").value = "  one enter  ";
press("Enter");
await flush();
assert.deepEqual(calls.at(-1), ["one enter", defaultPick("opus"), null, null]);
console.log("ok   Cmd-N says what enter starts under the text, and one enter starts it");

const edited = { models: [
  { id: "opus", label: "Opus 5.5", agent: "claude", spec: "claude-opus-5-5", efforts: ["low", "max"] },
  { id: "sol", label: "6.2 Sol", agent: "pi", spec: "openai-codex/gpt-6.2-sol", efforts: ["off"] },
], defaults: { claude: "opus", pi: "sol" } };
open!({ choice: { model: "opus", effort: "max" }, workflows, catalog: edited });
assert.deepEqual(names(), ["default", "Opus 5.5", "6.2 Sol"]);
assert.equal(effortIn(rowOf("model", "opus")).text, "Max");
assert.deepEqual(how(), ["Opus 5.5", "Max"]);
reset();
for (const model of models) {
  for (const effort of model.efforts) {
    reset();
    get("how-pick").click();
    assert.equal(step(), "pick");
    assert.equal(focused, get("text"));
    for (let tries = 0; effortIn(rowOf("model", model.id)).text !== effortLabel[effort]; tries++) {
      assert.ok(tries < model.efforts.length);
      effortIn(rowOf("model", model.id)).click();
      assert.equal(step(), "pick");
      assert.equal(lit(), model.label);
    }
    rowOf("model", model.id).click();
    assert.equal(step(), "write");
    assert.deepEqual(how(), [model.label, effortLabel[effort]]);
    assert.equal(effortIn(rowOf("model", model.id)).text, effortLabel[effort]);
    get("text").value = "  start the task  ";
    press("Enter");
    await flush();
    assert.deepEqual(calls.at(-1), ["start the task", { model: model.id, effort }, null, null]);
  }
}
console.log("ok   Cmd-N lists every model with its effort on the row, a click on the effort steps it, and a click on the row takes it");

reset();
get("text").value = "pick by typing";
const before = calls.length;
press("Tab");
assert.equal(step(), "pick");
assert.equal(get("text").readOnly, true);
assert.equal(lit(), "Opus 5.5");
say("so");
assert.equal(get("query").text, "so");
assert.deepEqual(names(), ["6.2 Sol"]);
press("ArrowRight");
press("ArrowRight");
assert.equal(effortIn(rows()[0]!).text, "XHigh");
press("ArrowLeft");
assert.equal(effortIn(rows()[0]!).text, "High");
assert.equal(get("text").value, "pick by typing");
press("Enter");
assert.equal(calls.length, before);
assert.equal(step(), "write");
assert.equal(get("text").readOnly, false);
assert.deepEqual(how(), ["6.2 Sol", "High"]);
press("Enter");
await flush();
assert.deepEqual(calls.at(-1), ["pick by typing", { model: "sol", effort: "high" }, null, null]);
reset();
press("Tab");
assert.deepEqual(current(), ["Opus 5.5"]);
say("so");
assert.deepEqual(names(), ["6.2 Sol"]);
assert.equal(separators(), 0);
assert.deepEqual(hitsIn(rows()[0]!), ["So"]);
press("Escape");
console.log("ok   the list separates the kinds, checks the current choice, and lights what the filter matched");
reset();
get("text").value = "move and back";
press("Tab");
say("zzz");
assert.equal(get("list").children[0]!.text, "nothing matches");
press("Enter");
assert.equal(step(), "pick");
press("Backspace");
press("Backspace");
press("Backspace");
assert.equal(names().length, 5);
assert.equal(lit(), "default");
press("ArrowUp");
assert.equal(lit(), "6.2 Sol");
press("n", { ctrlKey: true, code: "KeyN" });
assert.equal(lit(), "default");
press("ArrowDown");
press("p", { ctrlKey: true, code: "KeyP" });
assert.equal(lit(), "default");
press("ArrowDown");
press("ArrowDown");
const cancelled = cancel;
press("Escape");
assert.equal(cancel, cancelled);
assert.equal(step(), "write");
assert.deepEqual(how(), ["Opus 5.5", "Medium"]);
press("Tab");
say("flow");
assert.deepEqual(names(), ["default"]);
press("Enter");
assert.deepEqual(how(), ["default", "research → implement"]);
press("Enter");
await flush();
assert.deepEqual(calls.at(-1), ["move and back", defaultPick("opus"), "default", null]);
reset();
press("Tab");
get("text").dispatch("mousedown");
assert.equal(step(), "write");
press("Tab");
rowOf("workflow", "default").click();
assert.equal(step(), "write");
assert.equal(focused, get("text"));
assert.deepEqual(how(), ["default", "research → implement"]);
press("Tab");
rowOf("model", "opus").dispatch("mousemove");
assert.equal(lit(), "Opus 5.5");
press("ArrowDown");
assert.equal(lit(), "Fable 5.2");
const dismissed = cancel;
get("scrim").dispatch("mousedown");
assert.equal(step(), "write");
assert.equal(cancel, dismissed);
assert.deepEqual(how(), ["default", "research → implement"]);
get("how-pick").click();
get("card").dispatch("mousedown", { target: get("how-pick") });
assert.equal(step(), "pick");
get("how-pick").click();
assert.equal(step(), "write");
press("Tab");
get("card").dispatch("mousedown", { target: get("start") });
assert.equal(step(), "write");
console.log("ok   Cmd-N: tab opens the list, typing filters it, arrows move and set the effort, enter takes, esc returns without a change");

reset();
assert.equal(get("text").value, "");
result = { ok: false, why: "invalid settings" };
get("text").value = "keep this";
press("Enter");
await flush();
assert.equal(get("trouble").text, "invalid settings");
assert.equal(step(), "write");
assert.equal(get("text").value, "keep this");
warned!(true);
assert.equal(get("discard").attrs.has("data-hidden"), false);
const closed = cancel;
press("Escape");
assert.equal(cancel, closed + 1);
result = { ok: true };
reset();
press("Enter");
assert.equal(cancel, closed + 2);
console.log("ok   a start that fails keeps the text and says why; enter on an empty model card closes it");

for (const blank of ["", "  \n "]) {
  reset();
  get("text").value = blank;
  const starts = calls.length;
  press("Tab");
  say("default");
  press("Enter");
  assert.equal(calls.length, starts);
  press("Enter");
  await flush();
  assert.equal(cancel, closed + 2);
  assert.equal(calls.length, starts + 1);
  assert.deepEqual(calls.at(-1), ["", defaultPick("opus"), "default", null]);
}
console.log("ok   choosing a workflow and pressing enter starts it without a description");

const sent = calls.length;
open!({ choice: null, workflows, catalog: null, trouble: "No harness has a model yet. Add one in Task ▸ Plugin Settings." });
assert.equal(get("trouble").textContent, "No harness has a model yet. Add one in Task ▸ Plugin Settings.");
assert.equal(get("trouble").attrs.has("data-hidden"), false);
assert.equal(get("models").attrs.has("data-hidden"), false);
assert.equal(get("fix").attrs.has("data-hidden"), false);
assert.equal(get("card").attrs.has("data-missing"), true);
assert.equal(get("models").label, "Open plugin settings");
assert.equal(get("fix").label, "Fix");
press("Enter");
press("Tab");
assert.equal(step(), "write");
assert.equal(calls.length, sent);
const hit = (key: string, extra: Record<string, unknown> = {}) => page.dispatch("keydown", { key, code: key, preventDefault() {}, ...extra });
hit("o", { metaKey: true });
assert.equal(openedModels, 0);
hit("o");
assert.equal(openedModels, 1);
hit("f");
assert.equal(fixes.length, 1);
const beforeMissingEsc = cancel;
hit("Escape");
assert.equal(cancel, beforeMissingEsc + 1);
reset();
assert.equal(get("trouble").attrs.has("data-hidden"), true);
assert.equal(get("models").attrs.has("data-hidden"), true);
assert.equal(get("card").attrs.has("data-missing"), false);
console.log("ok   Cmd-N without models shows only the trouble, with o to open the plugin settings, f to fix, esc to close");

const aliasCatalog = { ...fixtureCatalog, aliases: { nerd: { model: "sol", effort: "xhigh" }, "the bearded one": { model: "fable", effort: "high" } } };
const openWithAliases = () => open!({ choice: defaultPick("opus"), workflows, catalog: aliasCatalog, trouble: null });
openWithAliases();
const beforeBlankAlias = calls.length;
const beforeAliasCancel = cancel;
press("Tab");
rowOf("alias", "nerd").click();
press("Enter");
await flush();
assert.equal(cancel, beforeAliasCancel + 1);
assert.equal(calls.length, beforeBlankAlias);
openWithAliases();
assert.deepEqual(names().slice(0, 3), ["nerd", "the bearded one", "default"]);
get("text").value = "start as nerd";
press("Tab");
say("nerd");
assert.deepEqual(names(), ["nerd"]);
press("ArrowRight");
press("Enter");
assert.deepEqual(how(), ["nerd", "6.2 Sol XHigh"]);
press("Enter");
await flush();
assert.deepEqual(calls.at(-1), ["start as nerd", aliasCatalog.aliases.nerd, null, null]);
openWithAliases();
get("text").value = "start as fable";
press("Tab");
say("bearded fable");
assert.deepEqual(names(), ["the bearded one"]);
rows()[0]!.click();
assert.deepEqual(how(), ["the bearded one", "Fable 5.2 High"]);
press("Enter");
await flush();
assert.deepEqual(calls.at(-1), ["start as fable", aliasCatalog.aliases["the bearded one"], null, null]);
reset();
assert.equal(names().includes("nerd"), false);
console.log("ok   aliases lead the list, say their model and effort, and start with exactly that");

const saved = [
  { id: "20261028-120000-aaaaaaaa", text: "look at the feed", addedAt: 0 },
  { id: "20261028-110000-bbbbbbbb", text: "passe: dark mode", addedAt: 0 },
];
const openInbox = (focus: string | null) => open!({ choice: { model: "opus", effort: "medium" }, workflows, catalog: fixtureCatalog, trouble: null, inbox: { items: saved, focus } });
openInbox(null);
assert.equal(get("label").text, "inbox");
assert.equal(get("inbox").children.length, 2);
get("text").value = "a new idea";
press("Enter");
await flush();
assert.deepEqual(inboxCalls.at(-1), ["add", "a new idea"]);
assert.equal(get("text").value, "");
press("Tab");
assert.equal(step(), "inbox");
press("ArrowDown");
assert.equal(get("inbox").children[0]!.attrs.has("data-on"), true);
press("ArrowDown");
press("Backspace");
await flush();
assert.deepEqual(inboxCalls.at(-1), ["remove", saved[1]!.id]);
inboxItems!([saved[0]!]);
press("e");
assert.equal(get("text").value, "look at the feed");
get("text").value = "look at the feed again";
press("Enter");
await flush();
assert.deepEqual(inboxCalls.at(-1), ["edit", saved[0]!.id, "look at the feed again"]);
openInbox(saved[0]!.id);
assert.equal(get("inbox").children[0]!.attrs.has("data-on"), true);
press("Enter");
assert.equal(step(), "write");
assert.equal(get("label").text, "new task");
assert.equal(get("text").value, "look at the feed");
press("Enter");
await flush();
assert.deepEqual(calls.at(-1), ["look at the feed", defaultPick("opus"), null, saved[0]!.id]);
console.log("ok   Cmd-I: enter saves the field, down walks the list, backspace removes, e edits, enter on an item puts it on the card and enter starts it from the inbox");

const slackTodo = { id: "20261028-100000-cccccccc", text: "Slack to-do: ship it (Ana)\nhttps://example.slack.com/archives/C1/p1\n\nWhen the task is actually done, mark it done", addedAt: 0 };
const withSlack = [...saved, slackTodo];
open!({ choice: { model: "opus", effort: "medium" }, workflows, catalog: fixtureCatalog, trouble: null, inbox: { items: withSlack, focus: slackTodo.id } });
assert.equal(get("label").text, "inbox item");
assert.equal(get("total").text, "");
assert.equal(get("inbox").children.length, 1);
assert.equal(get("inbox").children[0]!.dataset.inbox, slackTodo.id);
assert.match(get("inbox").children[0]!.children[1]!.text, /mark it done/);
press("ArrowUp");
press("ArrowDown");
press("x");
assert.equal(get("inbox").children.length, 1);
assert.equal(get("text").value, "");
press("e");
assert.equal(get("text").value, slackTodo.text);
get("text").value = "Slack to-do: ship it today";
press("Enter");
await flush();
assert.deepEqual(inboxCalls.at(-1), ["edit", slackTodo.id, "Slack to-do: ship it today"]);
assert.equal(get("card").attrs.has("data-listed"), true);
const beforeRemove = cancel;
press("Backspace");
await flush();
assert.deepEqual(inboxCalls.at(-1), ["remove", slackTodo.id]);
assert.equal(cancel, beforeRemove + 1);
open!({ choice: { model: "opus", effort: "medium" }, workflows, catalog: fixtureCatalog, trouble: null, inbox: { items: withSlack, focus: slackTodo.id } });
const beforeGone = cancel;
inboxItems!(saved);
assert.equal(cancel, beforeGone + 1);
console.log("ok   an inbox item opened from the panel shows only that item, in full; arrows and typing do nothing; removing it or its leaving the inbox closes the popup");

const type = (text: string) => { get("text").value = text; get("text").dispatch("input"); };
reset();
type("half a thought");
const cancelCount = cancel;
press("Escape");
assert.equal(cancel, cancelCount + 1);
reset();
assert.equal(get("text").value, "half a thought");
openInbox(null);
assert.equal(get("text").value, "");
type("an inbox idea");
reset();
assert.equal(get("text").value, "half a thought");
press("Enter");
await flush();
assert.deepEqual(calls.at(-1), ["half a thought", defaultPick("opus"), null, null]);
reset();
assert.equal(get("text").value, "");
type("thrown away");
type("");
press("Escape");
reset();
assert.equal(get("text").value, "");
console.log("ok   Cmd-N keeps what you wrote when it closes, until the task starts or the text is cleared");

const paste = (files: File[], types = ["Files"]) => {
  let handled = false;
  get("text").dispatch("paste", { clipboardData: { files, types }, preventDefault() { handled = true; } });
  return handled;
};
const pictures = () => get("pictures").children;
const shot = new File(["first"], "image.png", { type: "image/png" });
const other = new File(["second"], "image.png", { type: "image/png" });
reset();
type("compare these");
assert.equal(paste([], ["text/plain"]), false);
assert.equal(paste([shot], ["text/plain", "Files"]), false, "spreadsheet cells paste as text");
assert.equal(paste([new File(["pdf"], "notes.pdf", { type: "application/pdf" })]), false);
assert.equal(paste([shot], ["text/html", "Files"]), true);
assert.equal(get("text").value, "compare these");
press("Tab");
assert.equal(paste([other]), false);
press("Escape");
press("Escape");
openInbox(null);
assert.equal(pictures().length, 0);
assert.equal(paste([other]), false);
reset();
assert.equal(pictures().length, 1);
assert.equal(paste([other, shot]), true);
assert.equal(pictures().length, 3);
pictures()[2]!.children[1]!.click();
assert.equal(focused, get("text"));
press("Backspace");
assert.equal(pictures().length, 2);
result = { ok: false, why: "not saved" };
press("Enter");
await flush();
assert.deepEqual(calls.at(-1), ["compare these", defaultPick("opus"), null, null, await shot.arrayBuffer(), await other.arrayBuffer()]);
assert.equal(pictures().length, 2);
assert.equal(get("text").readOnly, false);
result = { ok: true };
type("");
press("Backspace", { repeat: true });
assert.equal(pictures().length, 2);
press("Backspace");
press("Enter");
await flush();
assert.deepEqual(calls.at(-1), ["", defaultPick("opus"), null, null, await shot.arrayBuffer()]);
reset();
assert.equal(pictures().length, 0);
assert.equal(paste([new File([], "empty.png", { type: "image/png" })]), true);
assert.match(get("trouble").text, /empty/);
assert.equal(pictures().length, 0);
console.log("ok   pictures follow the task draft, not the inbox or picker, and only a successful start clears them");

const workhorseCatalog = { ...fixtureCatalog, aliases: { workhorse: { model: "opus", effort: "medium" } } };
const openOnWorkhorse = () => open!({ choice: defaultPick("opus"), workflows: [{ name: "bug", phases: [{ name: "architect" }] }], catalog: workhorseCatalog, trouble: null, task: "workhorse" });
openOnWorkhorse();
assert.deepEqual(how(), ["workhorse", "Opus 5.5 Medium"]);
type("plain task");
press("Enter");
await flush();
assert.deepEqual(calls.at(-1), ["plain task", workhorseCatalog.aliases.workhorse, null, null]);
openOnWorkhorse();
ticketAnswer = "bug";
type("PROJ-6100");
await flush();
assert.deepEqual(how(), ["bug", "architect"]);
type("not PROJ-6100 after all");
await flush();
assert.deepEqual(how(), ["workhorse", "Opus 5.5 Medium"]);
type("PROJ-6100");
press("Enter");
await flush();
assert.deepEqual(calls.at(-1), ["PROJ-6100", defaultPick("opus"), "bug", null]);
console.log("ok   Cmd-N opens on the catalog's default task pick, and a ticket's workflow still replaces it");

const ticketFlows = [{ name: "feature", phases: [{ name: "implement" }] }, { name: "bug", phases: [{ name: "architect" }] }];
const openTickets = () => open!({ choice: { model: "opus", effort: "medium" }, workflows: ticketFlows, catalog: fixtureCatalog, trouble: null });
openTickets();
ticketAnswer = "bug";
ticketInstant = "feature";
let openGate = () => {};
gate = new Promise((resolve) => { openGate = resolve; });
type("https://example.atlassian.net/browse/PROJ-6001");
assert.equal(asked.at(-1), "https://example.atlassian.net/browse/PROJ-6001");
await flush();
assert.deepEqual(how(), ["feature", "implement"], "the workflow that needs no command shows before the command answers");
gate = null;
openGate();
await flush();
assert.deepEqual(how(), ["bug", "architect"]);
press("Enter");
await flush();
assert.deepEqual(calls.at(-1), ["https://example.atlassian.net/browse/PROJ-6001", defaultPick("opus"), "bug", null]);
console.log("ok   a Jira ticket puts the instant workflow on the line, and the command's answer replaces it");
openTickets();
gate = new Promise((resolve) => { openGate = resolve; });
type("PROJ-6002");
press("Enter");
await flush();
assert.deepEqual(calls.at(-1), ["PROJ-6002", defaultPick("opus"), "feature", null]);
gate = null;
openGate();
await flush();
ticketInstant = null;
console.log("ok   enter does not wait for a command, and starts on what the line shows");
openTickets();
type("PROJ-6003");
press("Tab");
rowOf("workflow", "feature").click();
await flush();
assert.deepEqual(how(), ["feature", "implement"]);
type("PROJ-6003 and more");
await flush();
assert.deepEqual(how(), ["feature", "implement"]);
press("Enter");
await flush();
assert.deepEqual(calls.at(-1), ["PROJ-6003 and more", defaultPick("opus"), "feature", null]);
console.log("ok   a choice taken by hand is never overridden by a ticket");
openTickets();
type("PROJ-6004");
await flush();
type("PROJ-6004 ");
type("PROJ-6004");
await flush();
assert.equal(asked.filter((text) => text === "PROJ-6004").length, 1);
assert.deepEqual(how(), ["bug", "architect"]);
type("crashes on start, see PROJ-6004");
await flush();
assert.deepEqual(how(), ["Opus 5.5", "Medium"]);
press("Enter");
await flush();
assert.deepEqual(calls.at(-1), ["crashes on start, see PROJ-6004", defaultPick("opus"), null, null]);
console.log("ok   a text is looked up once, and when it leaves the text the line returns to what the card opened on");
ticketAnswer = null;
openTickets();
type("PROJ-6900");
await flush();
assert.deepEqual(how(), ["Opus 5.5", "Medium"]);
ticketAnswer = "bug";
const bugOnFile = { id: "20261028-100000-cccccccc", text: "PROJ-6005 crashes\nhttps://example.atlassian.net/browse/PROJ-6005", addedAt: 0, jira: { key: "PROJ-6005", type: "Bug" } };
open!({ choice: { model: "opus", effort: "medium" }, workflows: ticketFlows, catalog: fixtureCatalog, trouble: null, inbox: { items: [bugOnFile], focus: bugOnFile.id } });
press("Enter");
assert.equal(step(), "write");
await flush();
assert.deepEqual(how(), ["bug", "architect"]);
press("Escape");
ticketAnswer = null;
console.log("ok   an inbox item starts with its suggested workflow chosen");

const slackFlows = [...ticketFlows, { name: "slack", phases: [{ name: "triage" }] }];
const slackLink = "https://example.slack.com/archives/C0123ABCD/p1762851234567890";
const slackToStart = { id: "20261111-100000-dddddddd", text: `Slack to-do: can you look at this? (Ana)\n${slackLink}`, addedAt: 0 };
slackAnswer = "slack";
open!({ choice: { model: "opus", effort: "medium" }, workflows: slackFlows, catalog: fixtureCatalog, trouble: null, inbox: { items: [slackToStart], focus: slackToStart.id } });
press("Enter");
assert.equal(step(), "write");
await flush();
assert.deepEqual(how(), ["slack", "triage"]);
press("Escape");
open!({ choice: { model: "opus", effort: "medium" }, workflows: slackFlows, catalog: fixtureCatalog, trouble: null });
type(`look at ${slackLink}`);
await flush();
assert.deepEqual(how(), ["slack", "triage"]);
press("Enter");
await flush();
assert.deepEqual(calls.at(-1), [`look at ${slackLink}`, defaultPick("opus"), "slack", null]);
slackAnswer = null;
console.log("ok   whatever workflow passe suggests is chosen, from the inbox and from Cmd-N");

reset();
assert.equal(hints.start.text, "↩");
assert.equal(hints.move.text, "↑↓");
assert.equal(hints.cancel.text, "esc");
assert.equal(hints.start.parentElement!.hasAttribute("data-unbound"), false);
openKeys = { start: ["Ctrl+J"], cancel: [] };
reset();
assert.equal(hints.start.text, "⌃J", "the hint shows the first key the keymap gives");
assert.equal(hints.move.parentElement!.hasAttribute("data-unbound"), true, "an action with no key hides its hint");
assert.equal(hints.cancel.parentElement!.hasAttribute("data-unbound"), true);
const beforeRemapped = calls.length;
const beforeRemappedCancel = cancel;
get("text").value = "remapped";
press("Enter");
press("Escape");
await flush();
assert.equal(calls.length, beforeRemapped, "Enter starts nothing once the keymap drops it");
assert.equal(cancel, beforeRemappedCancel, "nor does esc close");
press("j", { ctrlKey: true, code: "KeyJ" });
await flush();
assert.equal(calls.length, beforeRemapped + 1);
assert.equal((calls.at(-1) as unknown[])[0], "remapped");
openKeys = composerSchema.properties.keys.default;
reset();
console.log("ok   the card's keys and hints come from the keymap passe sends");

type("");
assert.equal(get("start").disabled, true, "an empty card has nothing to start on a model");
assert.ok(get("card").attrs.has("data-empty"));
assert.equal(get("how-mark").children[0]!.dataset.maker, "claude");
type("start by button");
assert.equal(get("start").disabled, false);
assert.equal(get("card").attrs.has("data-empty"), false);
get("start").click();
assert.equal(get("start").disabled, true, "a second click cannot start the task again");
await flush();
assert.equal((calls.at(-1) as unknown[])[0], "start by button");
reset();
type("");
press("Tab");
say("default");
rowOf("workflow", "default").click();
assert.equal(step(), "write");
assert.deepEqual(how(), ["default", "research → implement"]);
assert.deepEqual(get("how-mark").children, [], "a workflow has no single maker");
assert.equal(get("start").disabled, false, "a workflow starts without text");
console.log("ok   a click on a row chooses it, the button starts what the card shows, and Start waits for something to start");
