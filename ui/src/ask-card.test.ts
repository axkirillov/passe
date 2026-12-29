import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { createContext, runInContext } from "node:vm";
import { buildSync } from "esbuild";

class Element {
  id: string;
  className = "";
  textContent = "";
  title = "";
  type = "";
  tabIndex = 0;
  hidden = false;
  disabled = false;
  dataset: Record<string, string> = {};
  style: Record<string, string> = {};
  attributes = new Map<string, string>();
  children: Element[] = [];
  found = new Map<string, Element>();
  handlers = new Map<string, () => unknown>();
  classList = { contains: () => false, toggle() {} };
  constructor(id = "") { this.id = id; }
  append(...children: Element[]) { this.children.push(...children); }
  replaceChildren(...children: Element[]) { this.children = children; }
  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  removeAttribute(name: string) { this.attributes.delete(name); }
  addEventListener(name: string, handler: () => unknown) { this.handlers.set(name, handler); }
  querySelector(selector: string) {
    if (!this.found.has(selector)) this.found.set(selector, new Element());
    return this.found.get(selector)!;
  }
}

const elements = new Map<string, Element>();
const byId = (id: string) => {
  if (!elements.has(id)) elements.set(id, new Element(id));
  return elements.get(id)!;
};
let set!: (face: unknown, file: string) => void;
let answer!: (result: { ok: boolean; why?: string }) => void;
const pressed: string[] = [];
const code = buildSync({ entryPoints: [fileURLToPath(new URL("./ask-card.ts", import.meta.url))], bundle: true, write: false, format: "iife", platform: "browser" }).outputFiles[0]!.text;
runInContext(code, createContext({
  document: { getElementById: byId, createElement: () => new Element(), createTextNode: () => new Element(), addEventListener() {} },
  window: {}, ResizeObserver: class { observe() {} },
  passe: { askCard: {
    onSet(handler: typeof set) { set = handler; }, onPlace() {}, headerHeight() {},
    press(id: string) { pressed.push(id); return new Promise(done => { answer = done; }); },
  } },
}));

const face = (label = "Merge", trouble?: string) => ({ heading: "Merge PR #7?", buttons: [{ id: "merge", label }], trouble });
const button = () => byId("buttons").children[0]!;
set(face(), "one.md");
const first = button();
set(face("Merge", "Merge #6 first."), "one.md");
assert.equal(button(), first, "a redraw with the same buttons keeps the button under the pointer");
assert.equal(byId("trouble").textContent, "Merge #6 first.");

const press = first.handlers.get("click")!();
assert.deepEqual(pressed, ["merge"]);
assert.equal(first.disabled, true, "a press shows at once and cannot be repeated");
assert.equal(first.attributes.get("aria-busy"), "true");
answer({ ok: false, why: "That session is gone." });
await press;
assert.equal(first.disabled, false);
assert.equal(first.attributes.has("aria-busy"), false);
assert.equal(byId("trouble").textContent, "That session is gone.");

set(face("Merging…"), "one.md");
assert.notEqual(button(), first, "changed buttons are drawn again");
const merging = button();
set(face("Merging…"), "two.md");
assert.notEqual(button(), merging, "another card gets its own buttons");
console.log("ok   a card button shows a press at once and survives a redraw");
