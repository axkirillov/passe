import { activityStore, stableError, type Activity, type ActivityUpdate } from "../../src/activity.ts";

const detailLines = 3;

export type ActivityOptions = { tabbed?: boolean; onCount?: (live: number) => void; onDismiss?: (item: Activity) => void; go?: (pane: string) => void };

export function createActivity(host: HTMLElement, now: () => number = Date.now, fix?: (items: Activity[]) => void, act?: (item: Activity, secondary: boolean) => void, options: ActivityOptions = {}) {
  const store = activityStore(now);
  const fixing = new Map<string, number>();
  let actionLabel: string | undefined;
  const opened = new Set<string>();
  let batches = 0;
  let history = false;
  let attentionOnly = false;
  let collapsed = false;
  let sequence = 0;
  let signature = "";
  const announcer = document.createElement("div");
  announcer.className = "activity-announcer";
  announcer.setAttribute("role", "status");
  const content = document.createElement("div");
  host.setAttribute("role", "region");
  host.setAttribute("aria-label", "Activity");
  host.append(content, announcer);

  function button(label: string, key: string, act: () => void, text = label): HTMLButtonElement {
    const el = document.createElement("button");
    el.type = "button";
    el.textContent = text;
    el.dataset.activityControl = key;
    el.setAttribute("aria-label", label);
    el.addEventListener("click", () => { act(); render(); });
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
    el.className = `activity-item lined ${item.state}`;
    if (item.state === "attention") el.dataset.claim = "needs";
    if (item.state === "offer" || item.state === "standing" || item.state === "tracked") el.dataset.claim = "accent";
    const header = document.createElement("div");
    header.className = "activity-item-heading";
    const glyph = item.icon || { running: "◌", success: "✓", attention: "!", offer: "↑", standing: "≈", tracked: "↻" }[item.state];
    const icon = span(glyph, "activity-icon");
    icon.setAttribute("aria-label", { running: "running", success: "success", attention: "Needs attention", offer: "Available", standing: "Standing", tracked: "Tracked" }[item.state]);
    header.append(icon, span(item.title, "activity-title"));
    header.append(span(timeOf(item), "activity-time"));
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
    if (item.detail) el.append(...detailOf(item.id, item.detail));
    const actions: HTMLButtonElement[] = [];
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

  function appendButtons(el: HTMLElement, actions: HTMLButtonElement[]) {
    if (actions.length) {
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
      const control = button(`${label}: ${item.title}`, `${key}:${item.id}`, () => act!(item, secondary), label);
      control.className = "activity-act button";
      return control;
    }
    const actions = [take(item.action, false)];
    if (item.secondaryAction) actions.push(take(item.secondaryAction, true));
    return actions;
  }

  function timeOf(item: Activity): string {
    const elapsed = Math.max(0, Math.floor((now() - item.startedAt) / 1000));
    return item.state === "running"
      ? elapsed < 60 ? `${elapsed}s` : `${Math.floor(elapsed / 60)}m ${elapsed % 60}s`
      : new Date(item.updatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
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
    return !!actionLabel && groupable(item);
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
    el.className = "activity-item lined attention activity-group";
    el.dataset.claim = "needs";
    const header = document.createElement("div");
    header.className = "activity-item-heading";
    const icon = span("!", "activity-icon");
    icon.setAttribute("aria-label", "Needs attention");
    const title = `${members.length} failures`;
    header.append(icon, span(title, "activity-title"), span(timeOf(latest), "activity-time"));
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
      appendButtons(one, actButtons(item));
      el.append(one);
    }
    if (fix && actionLabel) el.append(fixButton(members, `${actionLabel} ${title}`));
    return el;
  }

  function unitsOf(items: Activity[]): Activity[][] {
    const units: Activity[][] = [];
    const groups = new Map<string, Activity[]>();
    for (const item of items) {
      const key = fix && groupable(item) && !item.dismissed ? `fix:${fixing.get(item.id) ?? "open"}` : undefined;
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
    const recent = store.recent();
    const live = standingFirst(store.live());
    const running = recent.filter(item => item.state === "running").length;
    const attention = recent.filter(item => item.state === "attention" && !item.dismissed).length;
    const stamp = JSON.stringify([actionLabel, recent, live.map(item => item.id), [...fixing.entries()], [...opened], history, attentionOnly, collapsed, running ? Math.floor(now() / 1000) : 0]);
    if (stamp === signature) return;
    signature = stamp;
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
      const replacement = Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find(el => el.dataset.activityControl === focused);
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
    dispose: () => clearInterval(timer),
  };
}
