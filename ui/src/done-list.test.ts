import assert from "node:assert/strict";
import type { DoneItem } from "../../src/done-item.ts";

class Element {
  tag: string;
  className = "";
  type = "";
  text = "";
  value = "";
  dataset: Record<string, string> = {};
  attributes: Record<string, string> = {};
  children: Element[] = [];
  handlers = new Map<string, (() => void)[]>();
  constructor(tag = "div") { this.tag = tag; }
  set textContent(value: string) { this.text = value; this.children = []; }
  get textContent(): string { return this.text + this.children.map(child => child.textContent).join(""); }
  setAttribute(name: string, value: string) { this.attributes[name] = value; }
  append(...children: Element[]) { this.children.push(...children); }
  replaceChildren(...children: Element[]) { this.children = [...children]; }
  addEventListener(key: string, fn: () => void) { this.handlers.set(key, [...this.handlers.get(key) ?? [], fn]); }
  fire(key: string) { for (const fn of this.handlers.get(key) ?? []) fn(); }
  all(): Element[] { return this.children.flatMap(child => [child, ...child.all()]); }
}

Object.assign(globalThis, { document: { createElement: (tag: string) => new Element(tag) } });
const { createDoneList } = await import("./done-list.ts");

function check(name: string, actual: unknown, expected: unknown): void {
  assert.deepEqual(actual, expected, name);
  console.log(`ok - ${name}`);
}

const host = new Element();
let clock = new Date(2026, 9, 29, 15, 0, 0);
const opened: string[] = [];
const ticketed: string[] = [];
const counts: number[] = [];
const list = createDoneList(host as unknown as HTMLElement, () => clock, id => opened.push(id), id => ticketed.push(id), n => counts.push(n));
const rows = () => host.all().filter(one => one.className.includes("done-row"));
const pick = () => host.all().find(one => one.tag === "select")!;
const link = (label: string) => ({ label, url: `https://example.invalid/${label}` });

list.update([]);
check("an empty list says so for today", host.textContent.includes("nothing done today"), true);
check("the dropdown offers yesterday after today", pick().children.map(one => one.value), ["today", "yesterday", "last 7 days", "last 30 days", "all"]);
check("the dropdown starts on today", pick().value, "today");

const items: DoneItem[] = [
  { id: "20261029-100000-aaaaaaaa", name: "passe: dark mode", link: link("report"), task: "t1", doneAt: new Date(2026, 9, 29, 10).getTime() },
  { id: "20261025-100000-bbbbbbbb", name: "feed export fix", doneAt: new Date(2026, 9, 25, 10).getTime() },
];
list.update(items);
check("today shows only what was done today", rows().map(row => row.children[0]!.textContent), ["passe: dark mode"]);
check("a row has the session name and the provider’s link label", rows()[0]!.children.map(one => one.textContent), ["passe: dark mode", "report"]);
check("the tab counts the rows shown", counts.at(-1), 1);

pick().value = "last 7 days";
pick().fire("change");
check("a wider range shows more", rows().length, 2);
check("a row without a link has only its name", rows()[1]!.children.length, 1);
check("the count follows the range", counts.at(-1), 2);

rows()[1]!.children[0]!.fire("click");
rows()[0]!.children[1]!.fire("click");
check("the name opens the task, the key opens the ticket", [opened, ticketed], [["20261025-100000-bbbbbbbb"], ["20261029-100000-aaaaaaaa"]]);

pick().value = "yesterday";
pick().fire("change");
check("yesterday has its own empty state", host.textContent.includes("nothing done yesterday"), true);
check("an empty yesterday counts zero", counts.at(-1), 0);
clock = new Date(2026, 9, 30, 0, 1, 0);
list.newDay();
check("yesterday advances at midnight", rows().map(row => row.children[0]!.textContent), ["passe: dark mode"]);
check("yesterday counts its matching rows", counts.at(-1), 1);
check("the range stays on yesterday after midnight", pick().value, "yesterday");
clock = new Date(2026, 9, 29, 15, 0, 0);
pick().value = "today";
pick().fire("change");
const drawn = counts.length;
list.newDay();
check("the same day does not redraw", counts.length, drawn);
clock = new Date(2026, 9, 30, 0, 1, 0);
list.newDay();
check("past midnight, today is empty again", host.textContent.includes("nothing done today"), true);
