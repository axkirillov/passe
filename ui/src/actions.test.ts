import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createContext, runInContext } from "node:vm";
import { buildSync } from "esbuild";
import type { Card, Ready, Step, WakeChoice } from "../../src/actions.ts";
import type { ErrorReport } from "../../src/error-report.ts";

type Listener = (event: Key) => void;
type Key = { key: string; code?: string; repeat?: boolean; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean; shiftKey?: boolean; preventDefault(): void; stopPropagation(): void };

class Element {
  tag: string;
  id = "";
  title = "";
  className = "";
  checked = false;
  disabled = false;
  open = false;
  get firstElementChild(): Element | undefined { return this.children.find(child => typeof child !== "string"); }
  value = "";
  placeholder = "";
  focused = false;
  children: (Element | string)[] = [];
  attributes = new Map<string, string>();
  listeners = new Map<string, Listener[]>();
  text = "";

  constructor(tag = "div") { this.tag = tag; }
  get textContent(): string { return this.text + this.children.map(child => typeof child === "string" ? child : child.textContent).join(""); }
  set textContent(text: string) { this.text = text; this.children = []; }
  append(...children: (Element | string)[]) { this.children.push(...children); }
  replaceChildren(...children: (Element | string)[]) { this.text = ""; this.children = [...children]; }
  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  removeAttribute(name: string) { this.attributes.delete(name); }
  hasAttribute(name: string) { return this.attributes.has(name); }
  toggleAttribute(name: string, on: boolean) {
    if (on) this.attributes.set(name, "");
    else this.attributes.delete(name);
  }
  addEventListener(name: string, listener: Listener) {
    this.listeners.set(name, [...this.listeners.get(name) ?? [], listener]);
  }
  focus() { this.focused = true; activeElement = this; }
  dispatch(event: string) { for (const listener of this.listeners.get(event) ?? []) listener(press("")); }
  click() { this.dispatch("click"); }
}

function press(key: string, over: Partial<Key> = {}): Key {
  return { key, preventDefault() {}, stopPropagation() {}, ...over };
}

const code = buildSync({
  entryPoints: [fileURLToPath(new URL("./actions.ts", import.meta.url))],
  bundle: true, write: false, format: "iife", platform: "browser",
}).outputFiles[0].text;
const page = readFileSync(new URL("../actions.html", import.meta.url), "utf8");
let activeElement: Element | undefined;
const elements = new Map<string, Element>();
const element = (id: string) => {
  if (!elements.has(id)) elements.set(id, Object.assign(new Element(id === "when" ? "input" : "div"), { id }));
  return elements.get(id)!;
};
for (const id of ["note", "question", "path", "trouble", "when"]) element(id).toggleAttribute("data-hidden", true);
const keydowns: Listener[] = [];
const calls: string[] = [];
let openCard!: (card: Card, step?: Step) => void;
let offerReady!: (ready: Ready[], how: { asked: boolean; fresh: boolean }) => void;
const fixed: ErrorReport[] = [];
const watchers: (() => void)[] = [];
let answer: { ok: true; note: string } | { ok: false; why: string } = { ok: true, note: "done" };
let stepAnswer: { ok: true } | { ok: false; why: string } = { ok: true };
const decisions: { choices: WakeChoice[]; until: number }[] = [];
let finish!: (result: { ok: true } | { ok: false; why: string }) => void;
runInContext(code, createContext({
  setInterval, clearInterval,
  MutationObserver: class { constructor(changed: () => void) { watchers.push(changed); } observe() {} },
  document: {
    get activeElement() { return activeElement; },
    getElementById: element,
    createElement: (tag: string) => new Element(tag),
    addEventListener: (name: string, listener: Listener) => { if (name === "keydown") keydowns.push(listener); },
  },
  passe: {
    parkScheduled: (key: string, agent: string, id: string) => { calls.push(`park:${key}:${agent}:${id}`); return Promise.resolve(answer); },
    actions: {
      onOpen: (handler: typeof openCard) => { openCard = handler; },
      onReady: (handler: typeof offerReady) => { offerReady = handler; },
      wake: (key: string) => { calls.push(`wake:${key}`); return Promise.resolve(answer); },
      decide: (choices: WakeChoice[], until: number) => { decisions.push({ choices: JSON.parse(JSON.stringify(choices)), until }); return Promise.resolve(answer); },
      snooze: (key: string, at: number) => { calls.push(`snooze:${key}:${at}`); return Promise.resolve(answer); },
      run: (sessionId: string, act: string, sent?: number | string) => {
        if (act === "snooze" || act === "schedule") {
          calls.push(`${act}:${sessionId}:${sent}`);
          return Promise.resolve(stepAnswer);
        }
        if (act === "done") {
          calls.push(`done:${sessionId}`);
          return new Promise(resolve => { finish = resolve; });
        }
        return Promise.resolve({ ok: true });
      },
      close: () => calls.push("close"),
    },
    errors: {
      act: (report: ErrorReport) => fixed.push(report),
      action: () => Promise.resolve({ label: "fix", key: "f" }),
    },
  },
}));

function key(name: string, over: Partial<Key> = {}) {
  for (const listener of keydowns) listener(press(name, over));
}
const settle = () => new Promise(resolve => setTimeout(resolve, 0));
const rows = () => element("list").children as Element[];
const labels = () => rows().map(row => (row.children[0] as Element).textContent);
const shown = (id: string) => !element(id).hasAttribute("data-hidden");

const one: Ready = { key: "a", readyAt: 12, taskTitle: "Fix the status listener", impact: "Stops pod restarts.", handoff: "Check the rollout.", agent: "claude", sessionId: "first", title: "tree-a", meta: "passe · claude", why: "gh run view 1 --exit-status exited 0", note: "Waiting for CI." };
const two: Ready = { key: "b", readyAt: 13, agent: "pi", sessionId: "second", title: "tree-b", meta: "passe · pi", why: "its snooze ended" };

assert.match(page, /id="when"/);
assert.match(page, /id="label"/);

offerReady([one], { asked: true, fresh: true });
assert.equal(element("label").textContent, "ready to wake");
assert.equal(element("title").textContent, "tree-a");
assert.equal(element("note").textContent, "gh run view 1 --exit-status exited 0");
assert.equal(element("question").textContent, "Waiting for CI.");
assert.deepEqual(labels(), ["wWake it", "sSnooze…", "pPark it"]);
assert.equal(shown("when"), false);
key("w");
await settle();
assert.deepEqual(calls.splice(0), ["wake:a"]);
console.log("ok   one ready session: its name, why it is ready, its note, and W wakes it");

offerReady([one], { asked: false, fresh: true });
key("w");
key("Enter");
await settle();
assert.deepEqual(calls.splice(0), [], "a card that opened by itself ignores keys for a moment, so typing elsewhere does not answer it");
console.log("ok   a card that opened by itself does not take the keystroke that was already on its way");

offerReady([one, two], { asked: true, fresh: true });
assert.equal(element("title").textContent, "Choose sessions to wake");
assert.equal(element("label").textContent, "2 ready");
const picks = () => element("picks").children as Element[];
assert.equal(picks()[0].firstElementChild!.textContent, "Fix the status listenerStops pod restarts.");
assert.equal(picks()[1].firstElementChild!.textContent, "tree-bits snooze ended");
const details = (index: number) => picks()[index].children[1] as Element;
assert.equal(details(0).open, false);
assert.match(details(0).textContent, /gh run view 1.*Check the rollout.*tree-a/);
assert.equal(element("preset").value, "tomorrow");
assert.equal(shown("until"), false);
assert.equal(element("apply").textContent, "Snooze 2");
key("W", { shiftKey: true });
key(" ");
assert.equal(element("apply").textContent, "Wake 1 · Snooze 1");
assert.equal(decisions.length, 0);
const expectedTomorrow = new Date();
expectedTomorrow.setDate(expectedTomorrow.getDate() + 1);
expectedTomorrow.setHours(9, 0, 0, 0);
element("apply").click();
key("Enter");
await settle();
assert.equal(decisions.length, 1);
const mixed = decisions.pop()!;
assert.equal(mixed.until, expectedTomorrow.getTime());
assert.deepEqual(mixed.choices.map(({ key, wake }) => [key, wake]), [["a", true], ["b", false]]);
console.log("ok   choices start empty, selecting does not act, one submit wakes the picks and snoozes the rest");

offerReady([one], { asked: true, fresh: true });
assert.equal(shown("esc-keys"), false, "the wake card offers no way to close it");
element("scrim").listeners.get("mousedown")![0](press(""));
key("Escape");
await settle();
assert.deepEqual(calls.splice(0), [], "neither a click outside nor esc closes the wake card");
assert.equal(element("label").textContent, "ready to wake");
key("s");
assert.equal(shown("esc-keys"), true, "snoozing offers esc to go back");
key("Escape");
assert.equal(element("label").textContent, "ready to wake");
assert.deepEqual(calls.splice(0), []);
console.log("ok   a click outside and esc do not dismiss a ready session");

offerReady([one], { asked: true, fresh: true });
const before = Date.now();
key("s");
key("Enter");
await settle();
const [tomorrow] = calls.splice(0);
const nine = new Date(Number(tomorrow.split(":")[2]));
assert.match(tomorrow, /^snooze:a:\d+$/);
assert.deepEqual([nine.getHours(), nine.getMinutes(), nine.getTime() > before], [9, 0, true]);
key("w");
await settle();
assert.deepEqual(calls.splice(0), [], "after an answer, nothing more until the new list comes");

offerReady([one], { asked: true, fresh: true });
key("s");
element("when").value = "soon";
key("Enter");
await settle();
assert.deepEqual(calls.splice(0), []);
assert.equal(shown("trouble"), true);
assert.match(element("trouble").textContent, /"soon" is not a time to come/);
assert.equal(element("card").hasAttribute("data-failed"), true);
key("Enter");
await settle();
assert.deepEqual(calls.splice(0), [], "while the trouble has the card, enter does nothing");
key("Escape");
assert.equal(shown("trouble"), false);
assert.equal(element("card").hasAttribute("data-failed"), false);
element("when").value = "2h";
key("Enter");
await settle();
const [typed] = calls.splice(0);
const at = Number(typed.split(":")[2]);
assert.ok(at >= before + 7_200_000 && at <= Date.now() + 7_200_000, "2h is two hours from now");
console.log("ok   snooze to 9:00 tomorrow or to a typed time, and a time that is not one is refused");

offerReady([one, two], { asked: true, fresh: true });
key(" ");
element("preset").value = "custom";
element("preset").dispatch("change");
assert.equal(shown("until"), true);
element("until").value = "not a time";
element("apply").click();
assert.equal(shown("trouble"), false);
assert.equal(shown("time-error"), true);
assert.equal(element("until").attributes.get("aria-invalid"), "true");
assert.equal(activeElement, element("until"));
assert.equal(decisions.length, 0);
element("until").value = "2h";
element("until").dispatch("input");
assert.equal(shown("time-error"), false);
details(0).open = true;
details(0).firstElementChild!.focus();
offerReady([two, one], { asked: false, fresh: false });
assert.equal(details(1).open, true);
assert.equal(activeElement, details(1).firstElementChild);
assert.equal(element("until").value, "2h");
key("Enter");
await settle();
const customized = decisions.pop()!;
assert.deepEqual(customized.choices.map(({ key, wake }) => [key, wake]), [["b", false], ["a", true]]);
assert.ok(customized.until >= before + 7_200_000 && customized.until <= Date.now() + 7_200_000);
offerReady([two, { ...one, sessionId: "replacement" }], { asked: false, fresh: false });
assert.equal(element("apply").textContent, "Snooze 2");
answer = { ok: false, why: "The ready sessions changed." };
key("Enter");
await settle();
assert.equal(element("trouble").textContent, "The ready sessions changed.");
answer = { ok: true, note: "done" };
console.log("ok   refresh preserves choices by identity and custom time; invalid times submit nothing");

offerReady([one], { asked: true, fresh: true });
answer = { ok: false, why: "tree-a is already waking." };
key("p");
await settle();
assert.deepEqual(calls.splice(0), ["park:a:claude:first"]);
assert.equal(element("trouble").textContent, "tree-a is already waking.");
answer = { ok: true, note: "done" };

offerReady([two], { asked: true, fresh: true });
key("s");
assert.equal(element("title").textContent, "tree-b");
offerReady([two], { asked: false, fresh: false });
assert.equal(element("label").textContent, "snooze", "a resend of the same list keeps the snooze step");
offerReady([one], { asked: false, fresh: false });
assert.equal(element("title").textContent, "tree-a", "the session being snoozed went, so the card shows what is left");
console.log("ok   a new list keeps the step in progress unless its session is gone");

openCard({ sessionId: "s", cwd: "/t", title: "live", meta: "passe · claude · idle", actions: [] });
assert.equal(shown("esc-keys"), true);
key("Escape");
element("scrim").listeners.get("mousedown")![0](press(""));
assert.deepEqual(calls.splice(0), ["close", "close"]);
console.log("ok   esc or a click outside closes the session card");

openCard({ sessionId: "s", cwd: "/t", title: "live", meta: "passe · claude · idle", actions: [{ act: "park", letter: "p", label: "Park it", says: "" }] });
assert.equal(element("label").textContent, "session");
assert.deepEqual(labels(), ["pPark it"]);
assert.equal(shown("when"), false);
key("w");
assert.deepEqual(calls.splice(0), [], "the ⌘K card does not answer wake letters");
console.log("ok   ⌘K over the wake card is the session card again");

const parkCard: Card = { sessionId: "s", cwd: "/t", title: "live", meta: "passe · claude · idle", actions: [{ act: "park", letter: "p", label: "Park it", says: "" }] };

const doneCard: Card = { sessionId: "s", cwd: "/t", title: "live", meta: "passe · claude · idle", actions: [
  { act: "park", letter: "p", label: "Park it", says: "" },
  { act: "done", letter: "d", label: "Done", says: "ends the workflow, then archives it" },
] };
openCard(doneCard);
key("d");
assert.deepEqual(calls.splice(0), ["done:s"]);
assert.equal(rows()[1].hasAttribute("data-on"), true, "the pressed row stays lit");
assert.equal(element("run").textContent, "p d or ↵ run", "the card does not follow the work");
key("d");
assert.deepEqual(calls.splice(0), [], "a second press before main answers does nothing");
finish({ ok: true });
await settle();
console.log("ok   Done is handed to main and the card does not wait on it");

openCard(doneCard);
key("d");
calls.splice(0);
finish({ ok: false, why: "live: closing is still running." });
await settle();
assert.equal(element("trouble").textContent, "live: closing is still running.");
assert.equal(element("run").textContent, "p d or ↵ run", "a refusal puts the keys back");
console.log("ok   an action main will not start says why and puts the keys back");

openCard(doneCard);
key("d");
calls.splice(0);
openCard(parkCard);
finish({ ok: false, why: "live: closing is still running." });
await settle();
assert.equal(element("trouble").hasAttribute("data-hidden"), true, "a newer card is not written over by the old action");
assert.equal(element("run").textContent, "p or ↵ run");
console.log("ok   a new card keeps its own keys");

const stepCard: Card = { sessionId: "s", cwd: "/t", title: "live", meta: "passe · claude · idle", actions: [
  { act: "snooze", letter: "s", label: "Snooze it…", says: "" },
  { act: "schedule", letter: "w", label: "Schedule it…", says: "" },
] };
openCard(stepCard);
key("s");
assert.equal(element("label").textContent, "snooze");
assert.equal(element("meta").textContent, "Bring it back at:");
assert.deepEqual(labels(), ["9:00 tomorrow", "9:00 next Monday"]);
assert.equal(element("when").focused, true);
key("Escape");
assert.deepEqual(labels(), ["sSnooze it…", "wSchedule it…"], "esc goes back to the session's actions");
assert.deepEqual(calls.splice(0), [], "esc on a step does not close the card");
key("s");
key("Enter");
await settle();
const [sessionSnooze] = calls.splice(0);
assert.match(sessionSnooze, /^snooze:s:\d+$/);
assert.equal(new Date(Number(sessionSnooze.split(":")[2])).getHours(), 9);
openCard(stepCard);
key("s");
element("when").value = "soon";
key("Enter");
await settle();
assert.deepEqual(calls.splice(0), []);
assert.match(element("trouble").textContent, /"soon" is not a time to come/);
key("Escape");
element("when").value = "30m";
key("Enter");
await settle();
assert.match(calls.splice(0)[0], /^snooze:s:\d+$/);
console.log("ok   Snooze it on a session asks for a time and sends it");

openCard(stepCard);
key("w");
assert.equal(element("label").textContent, "schedule");
assert.equal(element("meta").textContent, "Bring it back when:");
assert.deepEqual(labels(), []);
assert.equal(shown("when"), true);
assert.match(element("when").placeholder, /plain words/);
key("Enter");
await settle();
assert.deepEqual(calls.splice(0), [], "an empty condition is refused");
assert.equal(element("trouble").textContent, "Write what the session should wait for.");
key("Escape");
element("when").value = "  CI on PR 412 is green ";
key("Enter");
await settle();
assert.deepEqual(calls.splice(0), ["schedule:s:CI on PR 412 is green"]);
console.log("ok   Schedule it asks what to wait for, refuses an empty answer, and sends the words");

stepAnswer = { ok: false, why: "live: it is not idle." };
openCard(stepCard);
key("w");
element("when").value = "the deploy is done";
key("Enter");
await settle();
calls.splice(0);
assert.equal(element("trouble").textContent, "live: it is not idle.");
assert.deepEqual(labels(), ["sSnooze it…", "wSchedule it…"], "a refusal goes back to the actions");
stepAnswer = { ok: true };
console.log("ok   a refused snooze or schedule says why on the session's actions");

openCard(stepCard, "snooze");
assert.equal(element("label").textContent, "snooze", "the row menu's Snooze it opens the card at the time step");
openCard(stepCard, "schedule");
assert.equal(element("label").textContent, "schedule", "the row menu's Schedule it opens the card at the condition");
console.log("ok   the card opens at the snooze or schedule step");

element("trouble").textContent = "gh pr merge: not mergeable";
element("fix").click();
assert.deepEqual(JSON.parse(JSON.stringify(fixed.splice(0))), [{ title: "Session card (⌘K): gh pr merge: not mergeable", detail: "gh pr merge: not mergeable", where: "Session card (⌘K)" }]);
assert.equal(element("fix").textContent, "Starting — see Activity");
element("fix").click();
assert.deepEqual(fixed, [], "a second click does not start a second session");
for (const changed of watchers) changed();
assert.equal(element("fix").textContent, "fFix");
console.log("ok   the plugin's action under the red line sends that line once, and is ready again when the line changes");

console.log("\nall ok");
