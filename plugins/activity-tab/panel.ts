import type { Activity, ActivityUpdate, PanelApi, PanelMount } from "passe/plugin-api";

const css = `
.activity-panel .action { font-size: var(--small); }
.activity-heading { flex-wrap: wrap; align-items: center; padding-block: 12px 8px; }
.activity-heading .total { margin-left: 0; }
.activity-heading .action:not(.label) { margin-left: auto; white-space: nowrap; }
.activity-item { padding: 10px var(--gutter); }
.activity-item + .activity-item { border-top: 1px solid var(--divider); }
.activity-item-heading { display: flex; align-items: baseline; gap: 8px; }
.activity-icon { flex: 0 0 16px; text-align: center; font-weight: 600; color: var(--accent); }
.running .activity-icon { color: var(--working); }
.success .activity-icon { color: var(--dim); }
.attention .activity-icon { color: var(--needs); }
.activity-item-heading:not(:has(.activity-dismiss)) { padding-right: 26px; }
.activity-title { flex: 1; min-width: 0; color: var(--title); font-weight: 600; overflow-wrap: anywhere; }
.activity-heading .action::first-letter { text-transform: uppercase; }
.activity-panel .activity-dismiss { flex: none; margin: -2px -4px -2px 0; width: 22px; font-size: 16px; line-height: 22px; border-radius: var(--radius-control); }
@media (max-width: 280px) {
  .activity-item-heading { display: grid; grid-template-columns: 16px minmax(0, 1fr) auto; gap: 2px 8px; }
  .activity-item-heading:not(:has(.activity-dismiss)) { padding-right: 0; }
  .activity-item-heading .age { grid-column: 2; grid-row: 2; margin-left: 0; justify-self: start; }
  .activity-item-heading .age::after { left: anchor(left); right: auto; }
  .activity-panel .activity-dismiss { grid-column: 3; grid-row: 1; }
}
.activity-panel .activity-dismiss:hover { color: var(--title); background: var(--hover); text-decoration: none; }
.activity-target, .activity-detail { margin-left: 24px; font-size: var(--small); overflow-wrap: anywhere; white-space: pre-wrap; }
.activity-target { display: block; margin-top: 2px; color: var(--said); }
.activity-buttons { display: flex; flex-wrap: wrap; gap: 6px; margin: 8px 0 0 24px; }
.activity-buttons .fix { margin: 0; }
.activity-buttons button { max-width: 100%; overflow-wrap: anywhere; }
.activity-worker { margin: 4px 0 0 24px; color: var(--accent); font-size: var(--small); overflow-wrap: anywhere; }
.activity-item.worked .activity-icon { color: var(--accent); }
.activity-detail { margin-top: 2px; color: var(--dim); }
.activity-detail[data-clamped] { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden; }
.activity-panel .activity-more-detail { display: block; margin: 2px 0 0 24px; }
.activity-member { margin-top: 8px; }
.activity-member + .activity-member { padding-top: 8px; border-top: 1px solid var(--divider); }
.activity-member-title { display: block; margin-left: 24px; color: var(--fg); font-size: var(--small); overflow-wrap: anywhere; }
.activity-tabs { padding: 0 var(--gutter) 8px; }
.activity-clear, .activity-more { display: block; margin: 6px var(--gutter) 8px auto; }
.activity-announcer { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
`;

const detailLines = 3;
const pressedMs = 10_000;
const heldMs = 2_000;

export type ActivityOptions = { tabbed?: boolean; onCount?: (live: number) => void; onDismiss?: (item: Activity) => void; go?: (pane: string) => void };

type ActivityApi = Pick<PanelApi, "relativeTime"> & { activity: Pick<PanelApi["activity"], "store" | "stableError"> };

export function createActivity({ activity: { store, stableError }, relativeTime }: ActivityApi, host: HTMLElement, now: () => number = Date.now, fix?: (items: Activity[]) => void, act?: (item: Activity, secondary: boolean) => void, options: ActivityOptions = {}) {
  const fixing = new Map<string, number>();
  const pressed = new Map<string, { secondary: boolean; at: number }>();
  let heldAt: number | undefined;
  let actionLabel: string | undefined;
  const opened = new Set<string>();
  let batches = 0;
  let history = false;
  let attentionOnly = false;
  let collapsed = false;
  let sequence = 0;
  let signature = "";
  const ages: ((now: number) => void)[] = [];
  const announcer = document.createElement("div");
  announcer.className = "activity-announcer";
  announcer.setAttribute("role", "status");
  const content = document.createElement("div");
  host.setAttribute("role", "region");
  host.setAttribute("aria-label", "Activity");
  host.append(content, announcer);

  const hold = (event: PointerEvent) => { if (event.button === 0) heldAt = now(); };
  const release = () => setTimeout(() => {
    if (heldAt === undefined) return;
    heldAt = undefined;
    render();
  }, 0);
  host.addEventListener("pointerdown", hold);
  document.addEventListener("pointerup", release);
  document.addEventListener("pointercancel", release);

  function button(label: string, key: string, act: () => void, text = label): HTMLButtonElement {
    const el = document.createElement("button");
    el.type = "button";
    el.textContent = text;
    el.dataset.activityControl = key;
    el.setAttribute("aria-label", label);
    el.addEventListener("click", () => { heldAt = undefined; act(); render(); });
    return el;
  }

  function span(text: string, className: string) {
    const el = document.createElement("span");
    el.className = className;
    el.textContent = text;
    return el;
  }

  function entry(item: Activity): HTMLElement {
    const el = document.createElement("article");
    el.className = `activity-item ${item.state}${item.worker ? " worked" : ""}`;
    if (item.state === "attention") el.dataset.claim = item.worker ? "accent" : "needs";
    if (item.state === "offer" || item.state === "standing" || item.state === "tracked") el.dataset.claim = "accent";
    const header = document.createElement("div");
    header.className = "activity-item-heading";
    const glyph = item.worker ? "↻" : item.icon || { running: "◌", success: "✓", attention: "!", offer: "↑", standing: "≈", tracked: "↻" }[item.state];
    const icon = span(glyph, "activity-icon");
    icon.setAttribute("aria-label", item.worker ? "Being worked on" : { running: "running", success: "success", attention: "Needs attention", offer: "Available", standing: "Standing", tracked: "Tracked" }[item.state]);
    header.append(icon, span(item.title, "activity-title"));
    header.append(timeOf(item));
    if (item.state !== "running" && item.state !== "standing" && item.state !== "tracked" && !item.dismissed) {
      const dismiss = button(`Dismiss ${item.title}`, `dismiss:${item.id}`, () => { store.dismiss(item.id); options.onDismiss?.(item); }, "×");
      dismiss.className = "activity-dismiss action soft";
      header.append(dismiss);
    }
    el.append(header);
    if (item.target) {
      const target = document.createElement("div");
      target.className = "activity-target";
      target.textContent = item.target;
      target.title = item.target;
      el.append(target);
    }
    if (item.worker) el.append(workerLine(item.worker.name));
    if (item.detail) el.append(...detailOf(item.id, item.detail));
    const actions: HTMLButtonElement[] = [];
    actions.push(...workerButtons(item));
    if (options.go && item.pane) {
      const pane = item.pane;
      const go = button(`Go to ${item.title}`, `go:${item.id}`, () => options.go!(pane), "go to it");
      go.className = "activity-act button";
      actions.push(go);
    }
    if (fix && fixable(item)) actions.push(fixButton([item], `${actionLabel} ${item.title}`));
    if (item.state !== "running" && item.state !== "success") actions.push(...actButtons(item));
    appendButtons(el, actions);
    return el;
  }

  function workerLine(name: string): HTMLElement {
    const line = document.createElement("div");
    line.className = "activity-worker";
    line.textContent = `Session working on it: ${name}`;
    return line;
  }

  function workerButtons(item: Activity): HTMLButtonElement[] {
    const pane = item.worker?.pane;
    if (!options.go || !pane) return [];
    const go = button(`Go to the session working on ${item.title}`, `worker:${item.id}`, () => options.go!(pane), "go to it");
    go.className = "activity-act button";
    return [go];
  }

  function appendButtons(el: HTMLElement, actions: HTMLButtonElement[], leads = true) {
    if (actions.length) {
      for (const action of leads ? actions.slice(1) : actions) action.className += " beside";
      const row = document.createElement("div");
      row.className = "activity-buttons";
      row.append(...actions);
      el.append(row);
    }
  }

  function actButtons(item: Activity): HTMLButtonElement[] {
    if (!act || !item.action) return [];
    function take(label: string, secondary: boolean) {
      const key = secondary ? "secondary" : "act";
      const press = pressed.get(item.id);
      const busy = press?.secondary === secondary;
      const control = button(`${label}: ${item.title}`, `${key}:${item.id}`, () => {
        pressed.set(item.id, { secondary, at: now() });
        act!(item, secondary);
      }, busy ? `${label}…` : label);
      control.className = "activity-act button";
      control.disabled = !!press;
      if (busy) control.setAttribute("aria-busy", "true");
      return control;
    }
    const actions = [take(item.action, false)];
    if (item.secondaryAction) actions.push(take(item.secondaryAction, true));
    return actions;
  }

  function timeOf(item: Activity) {
    const { element, update } = relativeTime(item.state === "running" ? item.startedAt : item.updatedAt, now());
    element.dataset.activityControl = `time:${item.id}`;
    ages.push(update);
    return element;
  }

  function detailOf(id: string, text: string): HTMLElement[] {
    const detail = document.createElement("div");
    detail.className = "activity-detail";
    detail.textContent = text;
    if (!long(text)) return [detail];
    const open = opened.has(id);
    detail.toggleAttribute("data-clamped", !open);
    const toggle = button(open ? "Show less" : "Show more", `more:${id}`, () => { if (open) opened.delete(id); else opened.add(id); }, open ? "less" : "more");
    toggle.className = "activity-more-detail action";
    toggle.setAttribute("aria-expanded", String(open));
    return [detail, toggle];
  }

  function long(text: string): boolean {
    return text.split("\n").length > detailLines || text.length > detailLines * 80;
  }

  function groupable(item: Activity): boolean {
    return item.state === "attention" && !item.pane && !(item.exclusiveAction && item.action);
  }

  function fixable(item: Activity): boolean {
    return !!actionLabel && item.state === "attention" && !item.pane && !item.worker;
  }

  function fixButton(items: Activity[], label: string): HTMLButtonElement {
    const sent = items.some(item => fixing.has(item.id));
    const start = button(label, `fix:${items[0].id}`, () => {
      if (items.some(item => fixing.has(item.id))) return;
      const batch = ++batches;
      for (const item of items) fixing.set(item.id, batch);
      fix!(items);
    }, sent ? "starting" : actionLabel);
    start.className = "activity-fix fix";
    start.disabled = sent;
    return start;
  }

  function grouped(members: Activity[]): HTMLElement {
    const [latest] = members;
    const el = document.createElement("article");
    const worker = latest.worker;
    el.className = `activity-item attention activity-group${worker ? " worked" : ""}`;
    el.dataset.claim = worker ? "accent" : "needs";
    const header = document.createElement("div");
    header.className = "activity-item-heading";
    const icon = span(worker ? "↻" : "!", "activity-icon");
    icon.setAttribute("aria-label", worker ? "Being worked on" : "Needs attention");
    const title = `${members.length} failures`;
    header.append(icon, span(title, "activity-title"), timeOf(latest));
    if (members.every(item => !item.dismissed)) {
      const dismiss = button(`Dismiss ${title}`, `dismiss:${latest.id}`, () => {
        for (const item of members) {
          store.dismiss(item.id);
          options.onDismiss?.(item);
        }
      }, "×");
      dismiss.className = "activity-dismiss action soft";
      header.append(dismiss);
    }
    el.append(header);
    if (worker) el.append(workerLine(worker.name));
    for (const item of members) {
      const one = document.createElement("div");
      one.className = "activity-member";
      one.append(span(item.title, "activity-member-title"));
      if (item.target) {
        const target = span(item.target, "activity-target");
        target.title = item.target;
        one.append(target);
      }
      if (item.detail) one.append(...detailOf(item.id, item.detail));
      appendButtons(one, actButtons(item), !worker && !(fix && actionLabel));
      el.append(one);
    }
    if (worker) appendButtons(el, workerButtons(latest));
    else if (fix && actionLabel) appendButtons(el, [fixButton(members, `${actionLabel} ${title}`)]);
    return el;
  }

  function unitsOf(items: Activity[]): Activity[][] {
    const units: Activity[][] = [];
    const groups = new Map<string, Activity[]>();
    for (const item of items) {
      const key = fix && groupable(item) && !item.dismissed
        ? item.worker ? `worker:${item.worker.name}` : `fix:${fixing.get(item.id) ?? "open"}`
        : undefined;
      if (!key) {
        units.push([item]);
        continue;
      }
      const group = groups.get(key);
      if (group) group.push(item);
      else {
        const fresh = [item];
        groups.set(key, fresh);
        units.push(fresh);
      }
    }
    return units;
  }

  function shownOf(unit: Activity[]): HTMLElement {
    return unit.length === 1 ? entry(unit[0]) : grouped(unit);
  }

  function render() {
    if (heldAt !== undefined && now() - heldAt < heldMs) return;
    for (const [id, { at }] of pressed) if (now() - at >= pressedMs) pressed.delete(id);
    const recent = store.recent();
    const live = standingFirst(store.live());
    const running = recent.filter(item => item.state === "running").length;
    const attention = recent.filter(item => item.state === "attention" && !item.dismissed).length;
    const stamp = JSON.stringify([actionLabel, recent, live.map(item => item.id), [...fixing.entries()], [...pressed.entries()], [...opened], history, attentionOnly, collapsed]);
    if (stamp === signature) {
      const current = now();
      for (const update of ages) update(current);
      return;
    }
    signature = stamp;
    ages.length = 0;
    const focused = document.activeElement instanceof HTMLElement && host.contains(document.activeElement)
      ? document.activeElement.dataset.activityControl : undefined;
    const scroll = host.scrollTop;
    if (!options.tabbed) host.toggleAttribute("data-hidden", recent.length === 0);
    host.toggleAttribute("data-history", history);
    options.onCount?.(live.filter(item => item.state !== "standing" && item.state !== "tracked").length);
    const heading = document.createElement("div");
    heading.className = "head activity-heading";
    if (!options.tabbed) {
      const collapse = button(collapsed ? "Expand activity" : "Collapse activity", "collapse", () => { collapsed = !collapsed; }, "ACTIVITY");
      collapse.className = "label action";
      collapse.setAttribute("aria-expanded", String(!collapsed));
      heading.append(collapse);
    }
    if (running || attention) heading.append(span([running ? `${running} running` : "", attention ? `${attention} attention` : ""].filter(Boolean).join(" · "), "total"));
    const toggle = button(history ? "Show live activity" : "Show recent activity", "history", () => { history = !history; collapsed = false; }, history ? "← live" : "recent ↗");
    toggle.className = "action";
    heading.append(toggle);
    content.replaceChildren(heading);
    if (!collapsed) {
      if (history) {
        const tabs = document.createElement("div");
        tabs.className = "activity-tabs tabs";
        for (const [only, label] of [[false, "recent"], [true, `needs attention · ${attention}`]] as const) {
          const tab = button(label, only ? "attention" : "recent", () => { attentionOnly = only; });
          tab.setAttribute("aria-pressed", String(attentionOnly === only));
          tabs.append(tab);
        }
        content.append(tabs);
      }
      const items = document.createElement("div");
      items.className = "activity-items";
      const units = unitsOf(history ? recent.filter(item => !attentionOnly || (item.state === "attention" && !item.dismissed)) : live);
      const shown = history ? units : units.slice(0, 3);
      items.append(...shown.map(shownOf));
      if (!shown.length) items.append(span(history ? "nothing here yet" : "no current activity", "quiet"));
      content.append(items);
      if (!history && units.length > 3) {
        const more = button(`Show ${units.length - 3} more notifications`, "more", () => { history = true; attentionOnly = false; }, `${units.length - 3} more · view all`);
        more.className = "activity-more action";
        content.append(more);
      }
      if (history) {
        const clear = button("Clear completed activity", "clear", () => store.clearCompleted(), "clear completed");
        clear.className = "activity-clear action";
        content.append(clear);
      }
    }
    host.scrollTop = scroll;
    if (focused) {
      const replacement = Array.from(host.querySelectorAll<HTMLElement>("button, time")).find(el => el.dataset.activityControl === focused);
      (replacement ?? heading.querySelector("button"))?.focus({ preventScroll: true });
    }
  }

  function standingFirst(items: Activity[]): Activity[] {
    return [...items.filter(item => item.state === "standing"), ...items.filter(item => item.state !== "standing")];
  }

  function update(item: ActivityUpdate) {
    if (item.state === "running" && item.quiet) return;
    if (item.state === "success" && item.quiet) item = { ...item, gone: true };
    const prior = store.recent().find(one => one.id === item.id);
    if (item.worker) fixing.delete(item.id);
    pressed.delete(item.id);
    store.update(item);
    if (!item.gone && (!prior || prior.state !== item.state)) announcer.textContent = `${item.title}. ${item.detail ?? ""}`;
    render();
  }
  render();
  const timer = setInterval(render, 1_000);
  return {
    update,
    offerAction(label: string | undefined) {
      actionLabel = label;
      render();
    },
    say(words: string, bad = false) {
      if (!words) return;
      update({ id: `notice-${now()}-${++sequence}`, title: bad ? "Needs attention" : "Done", state: bad ? "attention" : "success", detail: words, error: stableError("notice", words) });
    },
    dispose: () => {
      clearInterval(timer);
      host.removeEventListener("pointerdown", hold);
      document.removeEventListener("pointerup", release);
      document.removeEventListener("pointercancel", release);
    },
  };
}

export const mount: PanelMount = (element, api) => {
  api.style(css);
  element.classList.add("activity-panel");
  const activity = createActivity(api, element, Date.now, (items) =>
    api.activity.act(items.map((item) => ({
      title: item.title, detail: item.detail ?? "", where: "Activity", item: item.id,
      ...(item.target ? { target: item.target } : {}),
      ...(item.error ? { error: item.error } : {}),
    }))),
    (item, secondary) => api.activity.take(item.id, secondary, item.actionRecord),
    { tabbed: true, onCount: (live) => api.count(live), onDismiss: (item) => api.activity.dismiss(item.id), go: (pane) => api.focus(pane) });
  const offerAction = () => void api.activity.errorAction().then((action) => activity.offerAction(action?.label));
  offerAction();
  const stopUpdates = api.activity.onUpdate((update) => {
    activity.update(update);
    if (update.state === "attention") offerAction();
  });
  const stopSay = api.activity.onSay(activity.say);
  return () => {
    stopUpdates();
    stopSay();
    activity.dispose();
  };
};
