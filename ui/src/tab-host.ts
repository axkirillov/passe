import type { PanelApi, PanelMount, Unsubscribe } from "../../src/plugin-api.ts";
import type { Tab } from "../../src/panels.ts";
import { activityStore, stableError } from "../../src/activity.ts";
import { headingOf } from "../../src/inbox-item.ts";
import { ago } from "./say.ts";
import { relativeTime } from "./relative-time.ts";

const stores = new Map<string, ReturnType<typeof activityStore>>();

type Listener<T> = (value: T) => void;

function hub<T>(subscribe: (handler: Listener<T>) => void, keepLast: boolean) {
  const handlers = new Set<Listener<T>>();
  let last: { value: T } | undefined;
  let early: T[] | null = [];
  subscribe((value) => {
    if (keepLast) last = { value };
    else if (!handlers.size) early?.push(value);
    for (const handler of [...handlers]) handler(value);
  });
  return {
    listen(handler: Listener<T>): Unsubscribe {
      handlers.add(handler);
      if (last) handler(last.value);
      for (const value of early ?? []) handler(value);
      return () => { handlers.delete(handler); };
    },
    buffer() { early ??= []; },
    settle() { early = null; },
  };
}

const activityUpdates = hub(passe.onActivity, false);
const sayings = hub(passe.onSay, false);
const inboxItems = hub(passe.inbox.onItems, true);
const doneItems = hub(passe.done.onItems, true);
const messages = new Map<string, Set<Listener<unknown>>>();
passe.panels.onMessage((id, message) => {
  for (const handler of [...messages.get(id) ?? []]) handler(message);
});

type Mounted = { key: string; tab: HTMLElement; panel: HTMLElement; count: HTMLElement; hidden: boolean; stops: Unsubscribe[]; styles: HTMLElement[]; dispose?: () => void };

const tablist = document.querySelector<HTMLElement>(".left-tabs")!;
const top = document.getElementById("top")!;
const mounted = new Map<string, Mounted>();
let order: string[] = [];
let selected: string | undefined;
let applying = Promise.resolve();

function show(id: string | undefined): void {
  selected = id;
  for (const [one, { tab, panel }] of mounted) {
    tab.setAttribute("aria-selected", String(one === id));
    panel.toggleAttribute("data-hidden", one !== id);
  }
}

function settleSelection(): void {
  const visible = order.filter((id) => !mounted.get(id)?.hidden);
  if (!selected || !visible.includes(selected)) show(visible[0]);
  else show(selected);
}

function apiFor(id: string, at: Mounted): PanelApi {
  const store = stores.get(id) ?? activityStore();
  stores.set(id, store);
  const track = (stop: Unsubscribe) => { at.stops.push(stop); return stop; };
  return {
    count: (n) => { at.count.textContent = n ? String(n) : ""; },
    relativeTime,
    hide: (hidden) => {
      at.hidden = hidden;
      at.tab.toggleAttribute("data-hidden", hidden);
      settleSelection();
    },
    style: (css) => {
      const style = document.createElement("style");
      style.textContent = css;
      (document.head ?? document.body).append(style);
      at.styles.push(style);
    },
    send: (message) => passe.panels.send(id, message),
    onMessage: (handler) => {
      const set = messages.get(id) ?? new Set();
      messages.set(id, set.add(handler));
      return track(() => { set.delete(handler); });
    },
    openUrl: (url) => passe.panels.openUrl(url),
    focus: (pane) => passe.focus(pane),
    activity: {
      store,
      stableError,
      onUpdate: (handler) => track(activityUpdates.listen(handler)),
      onSay: (handler) => track(sayings.listen(handler)),
      take: (item, secondary, record) => passe.takeActivity(item, secondary, record),
      dismiss: (item) => passe.dismissActivity(item),
      errorAction: () => passe.errors.action(),
      act: (reports) => passe.errors.act(reports),
    },
    inbox: {
      headingOf,
      age: ago,
      onItems: (handler) => track(inboxItems.listen(handler)),
      open: (item) => passe.inbox.open(item),
      openTicket: (item) => passe.inbox.openTicket(item),
      refresh: () => passe.inbox.refresh(),
    },
    done: {
      onItems: (handler) => track(doneItems.listen(handler)),
      open: (item) => passe.done.open(item),
      openLink: (item) => passe.done.openLink(item),
    },
  };
}

function keyOf(tab: Tab): string {
  return `${tab.title}\0${tab.plugin}\0${tab.module}`;
}

function unmount(id: string): void {
  const at = mounted.get(id);
  if (!at) return;
  mounted.delete(id);
  try { at.dispose?.(); } catch (e) { passe.notify(`The ${id} tab did not close cleanly: ${String(e)}`, true); }
  for (const stop of at.stops) stop();
  for (const style of at.styles) style.remove();
  at.tab.remove();
  at.panel.remove();
}

type Load = (tab: Tab) => Promise<PanelMount>;

async function mount(tab: Tab, load: Load): Promise<void> {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "label action";
  button.id = `${tab.id}-tab`;
  button.setAttribute("role", "tab");
  button.setAttribute("aria-controls", `${tab.id}-panel`);
  button.textContent = tab.title;
  const count = document.createElement("span");
  count.className = "count";
  button.append(count);
  const panel = document.createElement("div");
  panel.className = "left-panel";
  panel.id = `${tab.id}-panel`;
  panel.dataset.panel = tab.id;
  panel.setAttribute("role", "tabpanel");
  panel.setAttribute("aria-labelledby", button.id);
  panel.toggleAttribute("data-hidden", true);
  const at: Mounted = { key: keyOf(tab), tab: button, panel, count, hidden: false, stops: [], styles: [] };
  button.addEventListener("click", () => {
    show(tab.id);
    button.scrollIntoView({ block: "nearest", inline: "nearest" });
  });
  mounted.set(tab.id, at);
  try {
    const run = await load(tab);
    const dispose = run(panel, apiFor(tab.id, at));
    if (typeof dispose === "function") at.dispose = dispose;
  } catch (e) {
    panel.textContent = `The ${tab.title} tab did not load: ${e instanceof Error ? e.message : String(e)}`;
    passe.notify(`The ${tab.title} tab from ${tab.plugin} did not load: ${e instanceof Error ? e.message : String(e)}`, true);
  }
}

async function apply(tabs: Tab[], load: Load): Promise<void> {
  activityUpdates.buffer();
  sayings.buffer();
  const wanted = new Map(tabs.map((tab) => [tab.id, tab]));
  for (const [id, at] of [...mounted]) {
    const tab = wanted.get(id);
    if (!tab || keyOf(tab) !== at.key) unmount(id);
  }
  order = tabs.map((tab) => tab.id);
  for (const tab of tabs) if (!mounted.has(tab.id)) await mount(tab, load);
  for (const id of stores.keys()) if (!wanted.has(id)) stores.delete(id);
  for (const id of order) {
    const at = mounted.get(id);
    if (!at) continue;
    at.tab.remove();
    at.panel.remove();
    tablist.append(at.tab);
    top.append(at.panel);
  }
  activityUpdates.settle();
  sayings.settle();
  settleSelection();
}

function scrollTabsByWheel(event: WheelEvent): void {
  if (event.ctrlKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
  tablist.scrollLeft += event.deltaY;
}

export function startTabs(load: Load): void {
  tablist.addEventListener("wheel", scrollTabsByWheel, { passive: true });
  passe.panels.onTabs((tabs) => {
    applying = applying.then(() => apply(tabs, load), () => apply(tabs, load));
  });
}

window.addEventListener("unload", () => {
  for (const id of [...mounted.keys()]) unmount(id);
});
