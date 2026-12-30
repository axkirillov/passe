import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { createContext, runInContext } from "node:vm";
import { buildSync } from "esbuild";
import { browserCatalog as fixtureCatalog } from "../../src/fixture-catalog.ts";

type Listener = (event: Record<string, unknown>) => void;

class Element {
  children: Element[] = [];
  parent: Element | null = null;
  attributes = new Map<string, string>();
  listeners = new Map<string, Listener[]>();
  className = "";
  value = "";
  dataset: Record<string, string> = {};
  textContent = "";
  scrollTop = 0;
  focused = false;
  classList = {
    add: (name: string) => { this.className = `${this.className} ${name}`.trim(); },
    contains: (name: string) => this.className.split(" ").includes(name),
  };

  append(...children: (Element | string)[]) {
    for (const value of children) {
      const child = typeof value === "string" ? Object.assign(new Element(), { textContent: value }) : value;
      child.parent = this;
      this.children.push(child);
    }
  }
  replaceChildren(...children: Element[]) {
    for (const child of this.children) child.parent = null;
    this.children = [];
    this.append(...children);
  }
  remove() {
    if (!this.parent) return;
    this.parent.children.splice(this.parent.children.indexOf(this), 1);
    this.parent = null;
  }
  get parentElement() { return this.parent; }
  contains(el: Element): boolean { return el === this || this.children.some(child => child.contains(el)); }
  closest(selector: string): Element | null {
    if (selector !== "[data-hidden]") throw new Error(`Unknown selector ${selector}`);
    return this.hasAttribute("data-hidden") ? this : this.parent?.closest(selector) ?? null;
  }
  getAttribute(name: string) { return this.attributes.get(name) ?? null; }
  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  removeAttribute(name: string) { this.attributes.delete(name); }
  hasAttribute(name: string) { return this.attributes.has(name); }
  toggleAttribute(name: string, on: boolean) {
    if (on) this.setAttribute(name, "");
    else this.removeAttribute(name);
  }
  addEventListener(name: string, listener: Listener) {
    this.listeners.set(name, [...this.listeners.get(name) ?? [], listener]);
  }
  dispatch(name: string, event: Record<string, unknown> = {}) {
    for (const listener of this.listeners.get(name) ?? []) listener(event);
  }
  focus() { this.focused = true; }
  select() {}
  scrollIntoView() {}
  scrollBy() {}
  querySelectorAll() { return []; }
}

class Button extends Element {}

function pending<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

const source = buildSync({
  entryPoints: [fileURLToPath(new URL("./logs.ts", import.meta.url))],
  bundle: true,
  write: false,
  format: "iife",
  platform: "browser",
}).outputFiles[0].text;

function fixture() {
  const elements = new Map<string, Element>();
  const element = (id: string) => {
    if (!elements.has(id)) elements.set(id, new Element());
    return elements.get(id)!;
  };
  element("open-key-hint").append(element("open-key"));
  const document = Object.assign(new Element(), {
    getElementById: element,
    createElement: (tag: string) => tag === "button" ? new Button() : new Element(),
    createTextNode: (text: string) => Object.assign(new Element(), { textContent: text }),
  });
  let onOpen!: (open: { task: string | null; mode: string; catalog: unknown }) => void;
  let files = pending<unknown[]>();
  let onBack!: () => void;
  let request = pending<unknown[]>();
  let history = pending<unknown>();
  let onClose!: () => void;
  let listed = 0;
  let bodies: { id: string; text: string; why?: string }[] = [];
  let textRequest: ReturnType<typeof pending<typeof bodies>> | undefined;
  const requests = pending<Record<string, string>>();
  const actions: string[] = [];
  let closed = 0;
  const api = {
    onOpen: (callback: typeof onOpen) => { onOpen = callback; },
    onClose: (callback: () => void) => { onClose = callback; },
    list: () => { listed++; return request.promise; },
    texts: (ids: string[]) => textRequest?.promise ?? Promise.resolve(bodies.filter(body => ids.includes(body.id))),
    cancelSearch() {},
    matches: async (terms: string[]) => ({
      hits: terms.map(term => bodies.filter(body => body.text.toLowerCase().includes(term)).map(body => body.id)),
      unreadable: 0,
    }),
    requests: () => requests.promise,
    open: async (id: string) => {
      actions.push(id);
      return { drawn: true };
    },
    close: () => { closed++; onClose(); },
  };
  const tasks = {
    onBack: (callback: () => void) => { onBack = callback; },
    back: () => onBack(),
    detail: (id: string) => { actions.push(`history:${id}`); return history.promise; },
    log: async (id: string) => { actions.push(`log:${id}`); return { drawn: true }; },
    focus: async () => ({ drawn: true }),
    read: async () => ({ drawn: true }),
    restore: async () => ({ ok: true, note: "" }),
    forget: async () => ({ ok: true, note: "" }),
  };
  const artifacts = {
    list: () => files.promise,
    open: async (path: string) => { actions.push(`artifact:${path}`); return { drawn: true }; },
  };
  const context = createContext({ document, HTMLElement: Element, HTMLButtonElement: Button, MutationObserver: class { observe() {} }, passe: { logs: api, tasks, artifacts, errors: { act() {}, action: () => Promise.resolve(undefined) } } });
  runInContext(source, context);
  const key = (key: string) => document.dispatch("keydown", {
    key, code: key, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, preventDefault() {},
  });
  const tab = (shiftKey = false) => document.dispatch("keydown", {
    key: "Tab", code: "Tab", ctrlKey: false, altKey: false, metaKey: false, shiftKey, preventDefault() {},
  });
  const chord = (key: string) => document.dispatch("keydown", {
    key, code: `Key${key.toUpperCase()}`, ctrlKey: true, altKey: false, metaKey: false, shiftKey: false, preventDefault() {},
  });
  return {
    element, key, chord, tab, actions,
    open: (task: string | null = null) => onOpen({ task, mode: "tasks", catalog: fixtureCatalog }),
    openArtifacts: () => onOpen({ task: null, mode: "artifacts", catalog: fixtureCatalog }),
    files: (value: unknown[]) => files.resolve(value),
    history: (value: unknown) => history.resolve(value),
    back: () => onBack(),
    request: () => request,
    requests: (text: Record<string, string>) => requests.resolve(text),
    resolve: (items: unknown[]) => { bodies = items as typeof bodies; request.resolve(items); },
    listed: () => listed,
    close: () => api.close(),
    delayText: () => { textRequest = pending<typeof bodies>(); return textRequest; },
    failHistory: () => history.reject(new Error("fixture task missing")),
    reject: () => request.reject(new Error("fixture read failure")),
    retry: () => { request = pending<unknown[]>(); onOpen({ task: null, mode: "tasks", catalog: fixtureCatalog }); },
    refresh: () => { request = pending<unknown[]>(); element("refresh").dispatch("click"); },
    search: (text: string) => { element("find").value = text; element("find").dispatch("input"); },
    selected: () => element("list").children.findIndex(row => row.hasAttribute("data-on")),
    closed: () => closed,
  };
}

function litIn(el: Element | string): string[] {
  if (typeof el === "string") return [];
  return el.className === "hit" ? [el.textContent] : el.children.flatMap(litIn);
}

function items(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    id: `item-${i}`,
    sessionId: `item-${i}`,
    title: `Fixture ${i}`,
    worktree: "fixture",
    cwd: "/fixture",
    text: "saved log",
    writtenAt: Date.now(),
    lastAt: Date.now(),
    openedAt: Date.now(),
    answeredAt: Date.now(),
    blocked: "gone",
  }));
}

const settle = () => new Promise<void>(resolve => setImmediate(resolve));

{
  const name = "tasks";
  for (const count of [0, 1, 120, 121]) {
    const f = fixture();
    f.open();
    f.resolve(items(count));
    await settle();
    for (let i = 0; i < 125; i++) f.key("ArrowDown");
    const last = count - 1;
    assert.equal(f.element("list").children.length, count > 120 ? 1 : count, `${name}: bounded page at ${count}`);
    assert.equal(f.selected(), last < 0 ? -1 : last % 120, `${name}: visible selection at ${count}`);
    f.key("Enter");
    await settle();
    assert.deepEqual(f.actions, count ? [`history:item-${last}`] : [], `${name}: Enter uses visible selection at ${count}`);
    console.log(`ok   ${name}: ${count} results stay within the visible rows`);
  }

  const empty = fixture();
  empty.open();
  assert.match(empty.element("quiet").textContent, /Loading/,  `${name}: pending load`);
  empty.resolve([]);
  await settle();
  assert.match(empty.element("quiet").textContent, /no saved/, `${name}: completed empty load`);
  empty.key("Enter");
  assert.deepEqual(empty.actions, [], `${name}: no action when empty`);
  console.log(`ok   ${name}: empty is not loading`);

  const failed = fixture();
  failed.open();
  failed.reject();
  await settle();
  assert.doesNotMatch(failed.element("quiet").textContent, /reading/, `${name}: failed load stops waiting`);
  assert.equal(failed.element("trouble").hasAttribute("data-hidden"), false, `${name}: failure is visible`);
  failed.search("anything");
  assert.equal(failed.element("trouble").hasAttribute("data-hidden"), false, `${name}: typing does not hide load failure`);
  failed.retry();
  assert.equal(failed.element("trouble").hasAttribute("data-hidden"), true, `${name}: reopen clears failure`);
  failed.resolve(items(1));
  await settle();
  assert.equal(failed.selected(), 0, `${name}: reopen retries load`);
  console.log(`ok   ${name}: load failure is visible and reopening retries`);

  const filtered = fixture();
  filtered.open();
  filtered.resolve(items(121));
  await settle();
  filtered.search("missing");
  assert.match(filtered.element("quiet").textContent, /incomplete/, `${name}: unmatched is not complete before indexing`);
  filtered.key("Enter");
  assert.deepEqual(filtered.actions, [], `${name}: no action without a match`);
  filtered.search("Fixture 120");
  assert.equal(filtered.selected(), 0, `${name}: filtering resets selection`);
  assert.deepEqual(litIn(filtered.element("list").children[0].children[0]), ["Fixture", "120"], `${name}: the words searched for are lit in the title`);
  filtered.key("Enter");
  await settle();
  assert.deepEqual(filtered.actions, ["history:item-120"], `${name}: filtering reaches a previously undrawn result`);
  console.log(`ok   ${name}: filtering makes later results reachable`);
}

{
  const f = fixture();
  const books = items(121);

  f.open();
  f.resolve(books);
  await settle();
  f.search("saved log");
  await settle();
  f.search("saved");
  const rows = [...f.element("list").children];
  for (let i = 0; i < 30; i++) f.key("ArrowDown");
  await settle();
  assert.ok(rows.every((row, i) => row === f.element("list").children[i]), "navigation keeps every rendered row");
  assert.equal(f.selected(), 30);
  assert.equal(rows.flatMap(row => row.children).filter(el => el.className === "excerpt").length, 1, "only the selected row has a preview");
  rows[2].dispatch("click");
  assert.equal(f.selected(), 2, "retained rows still select the right task on click");
  assert.deepEqual(f.actions, ["history:item-2"], "click opens the selected task");
  f.back();
  f.requests({ "item-120": "new request words" });
  await settle();
  f.search("new request");
  assert.equal(f.element("list").children.length, 1, "new request text invalidates the search cache");
  f.key("Enter");
  assert.equal(f.actions.at(-1), "history:item-120");
  console.log("ok   search text is reused, late requests refresh it, and navigation retains the rows");
}

for (const failed of [false, true]) {
  const f = fixture();
  f.open();
  const stale = f.request();
  f.retry();
  f.resolve([{ ...items(1)[0], title: "Current task" }]);
  await settle();
  if (failed) stale.reject(new Error("late failure"));
  else stale.resolve([{ ...items(1)[0], title: "Obsolete task" }]);
  await settle();
  f.search("current");
  assert.equal(f.element("list").children.length, 1);
  assert.equal(f.element("list").hasAttribute("data-hidden"), false, "late loads cannot replace the current books");
  assert.equal(f.element("trouble").hasAttribute("data-hidden"), true, "late failures cannot replace the current load state");
}
console.log("ok   reopened task lists ignore stale successes and failures");

const task = fixture();
task.open();
task.resolve(items(1));
await settle();
assert.equal(task.element("browser-label").textContent, "tasks");
task.key("Enter");
await settle();
assert.deepEqual(task.actions, ["history:item-0"]);
task.history({ id: "item-0", original: "<script>untrusted request</script>", sessions: [], requests: [], warnings: [], artifacts: [] });
await settle();
assert.equal(task.element("task-detail").hasAttribute("data-hidden"), false);
assert.equal(task.element("list").hasAttribute("data-hidden"), true);
const texts = (el: Element): string[] => [el.textContent, ...el.children.flatMap(texts)];
assert.ok(texts(task.element("task-detail")).includes("<script>untrusted request</script>"));
task.key("Enter");
await settle();
assert.deepEqual(task.actions, ["history:item-0", "log:item-0"], "Enter in task detail acts on the highlighted item");
task.tab();
assert.equal(task.element("open-key-hint").hasAttribute("data-hidden"), true, "an empty section does not advertise an Enter action");
task.key("Enter");
assert.deepEqual(task.actions, ["history:item-0", "log:item-0"], "an empty section cannot launch the previous selection");
task.key("Escape");
assert.equal(task.element("open-key-hint").hasAttribute("data-hidden"), false, "returning to the list restores its Enter action");
assert.equal(task.element("task-detail").hasAttribute("data-hidden"), true);
assert.equal(task.element("list").hasAttribute("data-hidden"), false);
assert.equal(task.closed(), 0, "back from detail preserves the task list");
console.log("ok   Tasks opens read-only detail, Enter acts on the highlighted item, and Escape goes back to its list");

const direct = fixture();
direct.open("item-0");
assert.deepEqual(direct.actions, ["history:item-0"], "a task named on open opens without a list read or keypress");
assert.equal(direct.listed(), 0);
assert.equal(direct.element("task-detail").hasAttribute("data-hidden"), false, "direct loading is a task page");
assert.equal(direct.element("list").hasAttribute("data-hidden"), true);
direct.failHistory();
await settle();
assert.equal(direct.element("task-detail").hasAttribute("data-hidden"), false, "a missing Done task stays on its error page");
assert.equal(direct.element("list").hasAttribute("data-hidden"), true, "a missing Done task never falls back to the list");
console.log("ok   a task named on open goes straight to its page");

const ctrlO = fixture();
ctrlO.open();
ctrlO.resolve(items(1));
await settle();
ctrlO.chord("o");
await settle();
assert.deepEqual(ctrlO.actions, ["item-0"], "⌃O opens the highlighted task's log");
console.log("ok   ⌃O on the list opens the log");

const staleTask = fixture();
staleTask.open();
staleTask.resolve(items(1));
await settle();
staleTask.key("Enter");
staleTask.open();
staleTask.history({ id: "item-0", sessions: [], requests: [], warnings: [], artifacts: [] });
await settle();
assert.equal(staleTask.element("task-detail").hasAttribute("data-hidden"), true, "late task detail cannot replace a reopened list");
console.log("ok   stale task detail is ignored after reopening");
const browsing = fixture();
browsing.openArtifacts();
assert.equal(browsing.element("browser-label").textContent, "artifacts");
assert.match(browsing.element("quiet").textContent, /reading every task's artifacts/);
browsing.resolve(items(2));
browsing.files([
  { task: "item-1", name: "shots/a.png", path: "/t/item-1/artifacts/shots/a.png", size: 10, writtenAt: Date.now() },
  { task: "item-0", name: "report.md", path: "/t/item-0/artifacts/report.md", size: 2048, writtenAt: Date.now() - 1000 },
]);
await settle();
assert.equal(browsing.element("list").children.length, 2);
assert.equal(browsing.element("total").textContent, "2 files in 2 tasks");
browsing.search("fixture 0");
assert.equal(browsing.element("list").children.length, 1, "a task's title narrows the list");
assert.deepEqual(litIn(browsing.element("list").children[0]), ["Fixture", "0"], "the words searched for are lit in the row");
browsing.key("Enter");
await settle();
assert.deepEqual(browsing.actions, ["artifact:/t/item-0/artifacts/report.md"]);
browsing.chord("t");
await settle();
assert.deepEqual(browsing.actions.at(-1), "history:item-0", "⌃T opens the file's task page");
browsing.history({ id: "item-0", sessions: [], requests: [], warnings: [], artifacts: [] });
await settle();
browsing.key("Escape");
assert.equal(browsing.element("browser-label").textContent, "artifacts", "back from the task page is the artifacts list");
assert.equal(browsing.element("list").children.length, 1);
console.log("ok   artifacts lists every task's files, Enter opens one, ⌃T goes to its task and Escape comes back");

const typed = fixture();
typed.openArtifacts();
typed.resolve(items(1));
typed.files([
  { task: "item-0", name: "shots/a.png", path: "/t/item-0/artifacts/shots/a.png", size: 1, writtenAt: Date.now() },
  { task: "item-0", name: "b.png", path: "/t/item-0/artifacts/b.png", size: 1, writtenAt: Date.now() - 1 },
  { task: "item-0", name: "login.md", path: "/t/item-0/artifacts/login.md", size: 1, writtenAt: Date.now() - 2 },
  { task: "item-0", name: "notes", path: "/t/item-0/artifacts/notes", size: 1, writtenAt: Date.now() - 3 },
]);
await settle();
assert.equal(typed.element("kind").hasAttribute("data-hidden"), true, "no type is chosen at first");
typed.tab();
assert.equal(typed.element("kind").textContent, ".png", "Tab goes to the most common type first");
assert.equal(typed.element("list").children.length, 2);
typed.tab();
assert.equal(typed.element("kind").textContent, ".md");
assert.equal(typed.element("list").children.length, 1);
typed.tab();
assert.equal(typed.element("kind").textContent, "no extension");
assert.equal(typed.element("list").children.length, 1);
typed.tab();
assert.equal(typed.element("kind").hasAttribute("data-hidden"), true, "after the last type comes all of them");
assert.equal(typed.element("list").children.length, 4);
typed.tab(true);
assert.equal(typed.element("kind").textContent, "no extension", "Shift-Tab goes back");
typed.tab();
typed.search(".png");
assert.equal(typed.element("list").children.length, 2, "a word with a dot matches the extension");
typed.search(".png shots");
assert.equal(typed.element("list").children.length, 1, "and the other words still narrow");
typed.search(".png .md");
assert.equal(typed.element("list").children.length, 3, "two types are either one");
typed.search("login");
typed.tab();
assert.equal(typed.element("list").hasAttribute("data-hidden"), true, "Tab's type and the words both apply");
assert.match(typed.element("quiet").textContent, /no \.png matches that/);
console.log("ok   artifacts filter by type: a dot word, and Tab through the types most common first");

{
  const f = fixture();
  f.open();
  f.reject();
  await settle();
  assert.equal(f.element("trouble").hasAttribute("data-hidden"), false);
  f.refresh();
  assert.equal(f.element("trouble").hasAttribute("data-hidden"), true, "Refresh after a failed load clears the failure");
  assert.match(f.element("quiet").textContent, /Loading/, "and shows the load again");
  f.resolve(items(1));
  await settle();
  assert.equal(f.selected(), 0, "and the retried load lands");
  assert.equal(f.listed(), 2);
  console.log("ok   Refresh after a failed load clears the failure and retries");
}

{
  const f = fixture();
  const slow = f.delayText();
  f.open();
  f.resolve(items(2));
  await settle();
  const excerptOf = () => f.element("list").children[0].children.find(el => el.className === "excerpt")!;
  assert.ok(texts(excerptOf()).includes("Loading preview…"), "a row's preview waits for its text");
  slow.resolve([{ id: "item-0", text: "# Heading\n\nthe words written under it\n" }]);
  await settle();
  assert.ok(texts(excerptOf()).includes("the words written under it"), "and shows the words when they arrive");
  assert.ok(!texts(excerptOf()).includes("Loading preview…"));
  console.log("ok   a row's preview is read on demand");
}

{
  const f = fixture();
  f.open();
  f.close();
  f.resolve(items(3));
  await settle();
  assert.equal(f.element("list").children.length, 0, "a list that arrives after close is dropped");
  f.retry();
  f.resolve(items(1));
  await settle();
  assert.equal(f.selected(), 0, "and the next opening loads afresh");
  const g = fixture();
  g.open("item-0");
  g.close();
  g.history({ id: "item-0", sessions: [], requests: [], warnings: [], artifacts: [] });
  await settle();
  assert.equal(g.element("task-detail").hasAttribute("data-hidden"), true, "a task page that arrives after close is dropped");
  console.log("ok   closing during a load drops the reply");
}
console.log("\nall ok");
