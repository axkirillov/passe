import { headingOf } from "../../src/inbox-item.ts";
import { ago } from "../../ui/src/say.ts";
import assert from "node:assert/strict";
import type { InboxItem } from "../../src/inbox-item.ts";

class Element {
  tag: string;
  className = "";
  type = "";
  disabled = false;
  text = "";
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
  click() { for (const fn of this.handlers.get("click") ?? []) fn(); }
  all(): Element[] { return this.children.flatMap(child => [child, ...child.all()]); }
}

Object.assign(globalThis, { document: { createElement: (tag: string) => new Element(tag) } });
const { createInboxList } = await import("./panel.ts");

function check(name: string, actual: unknown, expected: unknown): void {
  assert.deepEqual(actual, expected, name);
  console.log(`ok - ${name}`);
}

const host = new Element();
const opened: (string | undefined)[] = [];
const ticketed: string[] = [];
let finish!: () => void;
let fail!: (e: Error) => void;
let refreshes = 0;
const update = createInboxList({ headingOf, age: ago }, host as unknown as HTMLElement, () => 120_000, id => opened.push(id), id => ticketed.push(id), () => {
  refreshes++;
  return new Promise<void>((resolve, reject) => { finish = resolve; fail = reject; });
});

const refresh = () => host.all().find(one => one.className.includes("inbox-refresh"))!;
const rows = () => host.all().filter(one => one.className.includes("inbox-row"));
const add = () => host.all().find(one => one.className.includes("inbox-add"))!;

const filter = (name: string) => host.all().find(one => one.className.includes("inbox-filter") && one.textContent === name)!;
const what = (row: Element) => row.children.find(one => one.className === "what")!;
const titles = () => rows().map(row => what(row).textContent);

update([]);
check("an empty inbox says there are no issues", host.textContent.includes("no issues"), true);
refresh().click();
refresh().click();
check("refresh is available on an empty inbox and runs once while busy", [refreshes, refresh().disabled, refresh().textContent], [1, true, "refreshing…"]);
check("the heading offers three filters, with issues chosen", ["issues", "blocked", "notes"].map(name => filter(name).attributes["aria-pressed"]), ["true", "false", "false"]);
check("all and slack are gone", host.all().filter(one => one.className.split(" ").includes("inbox-filter")).map(one => one.textContent), ["issues", "blocked", "notes"]);

const items: InboxItem[] = [
  { id: "20261028-120000-aaaaaaaa", text: "look at the feed\nit retires too early", addedAt: 0 },
  { id: "20261028-110000-bbbbbbbb", text: "  passe: dark mode  ", addedAt: 60_000 },
  { id: "20261028-100000-cccccccc", issue: { label: "PROJ-6530", url: "https://example.atlassian.net/browse/PROJ-6530" }, text: "PROJ-6530 feed: batch export\nhttps://example.atlassian.net/browse/PROJ-6530", addedAt: 30_000 },
  { id: "20261028-090000-dddddddd", text: "please review (Ada)\nhttps://example.slack.com/archives/C1/p15", addedAt: 0 },
];
update(items);
check("issues show only ticket items, titled without the leading key", titles(), ["feed: batch export"]);
check("a ticket row shows the key as a button before the title", rows().map(row => row.children.map(one => one.className)), [["action inbox-ticket", "what", "age"]]);
check("the key button says the key", rows()[0]!.children[0]!.textContent, "PROJ-6530");
rows()[0]!.children[0]!.click();
check("the key opens the ticket", ticketed, ["20261028-100000-cccccccc"]);

filter("notes").click();
check("notes shows every item without a ticket, a Slack link among them", titles(), ["look at the feed", "passe: dark mode", "please review (Ada)"]);
check("a note row has no key button", rows().map(row => row.children.map(one => one.className)), [["what", "age"], ["what", "age"], ["what", "age"]]);
check("each row says how long ago it was added", rows().map(row => row.children.at(-1)!.textContent.length > 0), [true, true, true]);
check("the chosen filter is pressed, and the other is soft", ["issues", "notes"].map(name => filter(name).className), ["action soft inbox-filter", "action inbox-filter"]);
update(items);
check("the filter holds when the inbox changes", titles(), ["look at the feed", "passe: dark mode", "please review (Ada)"]);
check("item and filter updates do not reset a pending refresh", refresh().disabled, true);
fail(new Error("unavailable"));
await Promise.resolve();
check("a failed refresh reports the problem and allows retry", [host.textContent.includes("Could not refresh"), refresh().disabled], [true, false]);
refresh().click();
finish();
await Promise.resolve();
check("retry clears the error and keeps the selected filter", [refreshes, host.textContent.includes("Could not refresh"), refresh().textContent, filter("notes").attributes["aria-pressed"]], [2, false, "refresh", "true"]);

what(rows()[1]!).click();
add().click();
check("a title opens the ⌘I card on that item; add opens it empty", opened, ["20261028-110000-bbbbbbbb", undefined]);

update([items[2]!]);
check("notes with nothing to show says so", host.textContent.includes("no notes saved for later"), true);

filter("issues").click();
const tickets: InboxItem[] = ["PROJ-6531", "PROJ-6532", "PROJ-6533"].map((key, at) => ({ issue: { label: key, url: "https://example.atlassian.net/browse/" + key }, id: `20261028-10000${at}-eeeeeeee`, text: `${key} work\nhttps://example.atlassian.net/browse/${key}`, addedAt: 0 }));
const topEnd = () => host.all().filter(one => one.className === "inbox-top-end");
update([{ ...tickets[2]!, onTop: true }, tickets[0]!, tickets[1]!]);
check("a thin line follows the last item on top", host.children.at(-1)!.children.map(one => one.className), ["row inbox-row", "inbox-top-end", "row inbox-row", "row inbox-row"]);
update(tickets);
check("nothing on top, no line", topEnd().length, 0);
update(tickets.map(item => ({ ...item, onTop: true as const })));
check("all on top, no line", topEnd().length, 0);

update([{ ...items[2]!, blocked: true }, tickets[0]!, items[0]!]);
check("issues exclude blocked tickets", titles(), ["work"]);
filter("blocked").click();
check("blocked shows only blocked tickets", titles(), ["feed: batch export"]);
update(items);
check("refresh keeps blocked selected after the last blocker clears", host.textContent.includes("no blocked tickets"), true);
filter("issues").click();
check("unblocked tickets return to issues", titles(), ["feed: batch export"]);
