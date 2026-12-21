import type { LinePanelApi, LinePanelMount, LinePayload, Unsubscribe } from "../../src/plugin-api.ts";
import type { LinePanelRef } from "../../src/panels.ts";
import { mount as bundledMount } from "../../plugins/line/panel.ts";

type Listener<T> = (value: T) => void;

function hub<T>(subscribe: (handler: Listener<T>) => void, keepLast: boolean) {
  const handlers = new Set<Listener<T>>();
  let last: { value: T } | undefined;
  subscribe((value) => {
    if (keepLast) last = { value };
    for (const handler of [...handlers]) handler(value);
  });
  return (handler: Listener<T>): Unsubscribe => {
    handlers.add(handler);
    if (last) handler(last.value);
    return () => { handlers.delete(handler); };
  };
}

const lines = hub<LinePayload>((handler) => passe.onLine(handler as (line: Line) => void), true);
const keys = hub<boolean>(passe.onKeys, true);
const menuCloses = hub<void>((handler) => passe.onMenuClose(() => handler()), false);
const root = document.getElementById("line")!;

type Mounted = { key: string; styles: HTMLElement[]; dispose?: () => void };
let mounted: Mounted | undefined;
let applying = Promise.resolve();

function apiFor(at: Mounted): LinePanelApi {
  return {
    style: (css) => {
      const style = document.createElement("style");
      style.textContent = css;
      (document.head ?? document.body).append(style);
      at.styles.push(style);
    },
    notify: (words, bad) => passe.notify(words, bad),
    copy: (text) => passe.copy(text),
    focus: (address) => passe.focus(address),
    onLine: lines,
    onKeys: keys,
    releaseKeys: () => passe.releaseKeys(),
    ...(passe.lineNav && { lineNav: passe.lineNav }),
    menu: (sessionId) => passe.menu(sessionId),
    act: (sessionId, act) => passe.act(sessionId, act),
    rename: (sessionId, name) => passe.rename(sessionId, name),
    groupMenuOpened: () => passe.groupMenuOpened(),
    menuClosed: () => passe.menuClosed(),
    onMenuClose: (handler) => menuCloses(() => handler()),
    models: () => passe.models(),
    openModels: () => passe.openModels(),
    pressLineButton: (id, group) => passe.pressLineButton(id, group),
    endStray: (sessionId) => passe.endStray(sessionId),
    reviveStray: (sessionId) => passe.reviveStray(sessionId),
    restore: (sessionId) => passe.restore(sessionId),
    forget: (sessionId) => passe.forget(sessionId),
    openPr: (sessionId) => passe.openPr(sessionId),
    openTicket: (sessionId) => passe.openTicket(sessionId),
    unpark: (key, choice) => passe.unpark(key, choice),
    forgetParked: (key) => passe.forgetParked(key),
    archiveParked: (key) => passe.archiveParked(key),
    parkScheduled: (key, agent, sessionId) => passe.parkScheduled(key, agent, sessionId),
    wakeScheduled: (key) => passe.wakeScheduled(key),
    askWake: () => passe.askWake(),
    parkedTask: (key) => passe.parkedTask(key),
    parkedLog: (key) => passe.parkedLog(key),
    openParkedPr: (key) => passe.openParkedPr(key),
    openParkedTicket: (key) => passe.openParkedTicket(key),
  };
}

function unmount(): void {
  const at = mounted;
  if (!at) return;
  mounted = undefined;
  try { at.dispose?.(); } catch (e) { passe.notify(`The line did not close cleanly: ${String(e)}`, true); }
  for (const style of at.styles) style.remove();
  root.replaceChildren();
}

async function load(module: string, plugin: string): Promise<LinePanelMount> {
  const loaded = await import(module) as { mount?: unknown };
  if (typeof loaded.mount !== "function") throw new Error(`${plugin}'s line panel does not export a mount function.`);
  return loaded.mount as LinePanelMount;
}

async function apply(panel: LinePanelRef): Promise<void> {
  const key = `${panel.plugin}\0${panel.module ?? ""}`;
  if (mounted?.key === key) return;
  unmount();
  const at: Mounted = { key, styles: [] };
  mounted = at;
  try {
    const run = panel.module ? await load(panel.module, panel.plugin) : bundledMount;
    const dispose = run(root, apiFor(at));
    if (typeof dispose === "function") at.dispose = dispose;
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    root.textContent = `The line did not load: ${why}`;
    passe.notify(`The line from ${panel.plugin} did not load: ${why}`, true);
  }
}

if (passe.linePanel) {
  passe.linePanel.onPanel((panel) => {
    applying = applying.then(() => apply(panel), () => apply(panel));
  });
} else {
  void apply({ plugin: "line" });
}

window.addEventListener("unload", unmount);
