import { ago, rig } from "../../ui/src/say.ts";
import { relativeTime } from "../../ui/src/relative-time.ts";
import { createLineMenu } from "./menu.ts";
import { rowTitle } from "./titles.ts";
import { iconSaysAll, statusIconOf, statusMark } from "./status-icon.ts";
import { profile } from "../../src/harness-models.ts";
import { makerMark, makerOf, harnessMark } from "../../ui/src/maker.ts";
import { idleDetail, requestDetail } from "../../src/line-detail.ts";
import { createChips, selectChip } from "./chips.ts";
import { createFilterBar } from "./filter-bar.ts";
import type { LineBucket as Bucket, LineGone as Gone, LineGroup as Group, LineNavigationState, LinePanelMount, LineParked as Parked, LinePayload as Line, LineRowRef as RowRef, LineSession as Session } from "passe/plugin-api";
import css from "./panel.css";

export const mount: LinePanelMount = (element, api) => {
  const colours: Record<Bucket, string> = {
    needsYou: "var(--needs)",
    idle: "var(--idle)",
    working: "var(--working)",
    noWindow: "var(--danger)",
  };
  type Shown = string;

  api.style(css);
  element.classList.add("line-panel");
  const header = document.createElement("header");
  const clock = span("scanning", "clock");
  clock.id = "clock";
  header.append(span("passe", "name"), clock);
  const filterBar = document.createElement("div");
  filterBar.id = "filter-bar";
  filterBar.toggleAttribute("data-hidden", true);
  const groupHost = document.createElement("div");
  groupHost.id = "filter";
  filterBar.append(groupHost);
  const screen = document.createElement("div");
  screen.id = "screen";
  screen.toggleAttribute("data-hidden", true);
  const list = document.createElement("div");
  list.id = "list";
  list.toggleAttribute("data-hidden", true);
  const empty = document.createElement("div");
  empty.id = "empty";
  empty.textContent = "scanning…";
  element.append(header, filterBar, screen, list, empty);

  const staleBar = document.createElement("div");
  staleBar.id = "stale";
  staleBar.className = "warning";
  staleBar.toggleAttribute("data-hidden", true);

  list.before(staleBar);
  const say = (words: string, bad = false, quiet = false) => api.notify(words, bad, quiet);

  let ending: string | null = null;
  let ended: string | null = null;
  let reviving: string | null = null;
  let revived: string | null = null;
  let last: Line | null = null;
  let shown = new Set<Shown>(["working"]);
  let groupById = new Map<string, Group>();
  let order: Shown[] = [];
  let offered: Shown[] = [];
  let settled = false;
  const menu = createLineMenu(
    (id) => last?.sessions.find(session => session.sessionId === id) ?? last?.expos?.find(expo => expo.sessionId === id),
    (key) => last?.scheduled.find(one => one.key === key) ?? last?.parked.find(parked => parked.key === key),
    say,
    api,
  );

  let keyed = false;
  let frozen: string[] | null = null;
  let drawn = new Map<string, HTMLElement>();
  let drawnGroups: ReadonlySet<Shown> | undefined;

  const filters = createFilterBar(filterBar, groupHost, refilter, showAll);
  let chips = createChips<Shown>(groupHost, [], {}, show, openGroupMenu);
  chips.set(shown);

  function openGroupMenu(group: Shown, at: { x: number; y: number }) {
    menu.openGroup(titleOf(group), groupButtons(group), at);
  }

  function titleOf(group: Shown): string {
    return groupById.get(group)?.title ?? group;
  }

  function useGroups(next: Group[]) {
    const ids = next.map(group => group.id);
    groupById = new Map(next.map(group => [group.id, group]));
    if (ids.join("\0") === order.join("\0")) return;
    order = ids;
    chips.dispose();
    chips = createChips<Shown>(groupHost, ids, Object.fromEntries(next.map(group => [group.id, group.title])), show, openGroupMenu);
    const showingAll = !shown.size;
    shown = new Set([...shown].filter(id => groupById.has(id)));
    settled = settled && (showingAll || shown.size > 0);
  }

  const stops = [api.onLine(render)];
  stops.push(api.onKeys((on) => {
    keyed = on;
    frozen = null;
    redraw();
    if (keyed) frozen = [...drawn.keys()];
  }));
  const onKeydown = (event: KeyboardEvent) => {
    if (!keyed || event.defaultPrevented || menu.isOpen()) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const action = api.lineNav?.press({ key: event.key, shift: event.shiftKey }, navState()) ?? { kind: "none" };
    if (action.kind === "none") {
      if (event.key === "Escape") {
        event.preventDefault();
        api.releaseKeys();
      }
      return;
    }
    event.preventDefault();
    if (event.repeat && action.kind !== "release") return;
    if (action.kind === "release") {
      api.releaseKeys();
      return;
    }
    if (action.kind === "group") {
      const group = offered.find(id => id === action.id);
      if (group && (shown.size !== 1 || !shown.has(group))) show(group);
      if (action.release) api.releaseKeys();
      return;
    }
    const row = menuRows().find((el) => el.dataset.navKey === action.key);
    if (!row || row.hasAttribute("data-ended")) return;
    row.scrollIntoView({ block: "nearest" });
    const box = row.getBoundingClientRect();
    const at = { x: box.left + 12, y: box.top + Math.min(box.height, 24) };
    if (row.dataset.session) void menu.open(row.dataset.session, at);
    else if (row.dataset.parked) void menu.openParked(row.dataset.parked, at);
    if (action.release) api.releaseKeys();
  };
  document.addEventListener("keydown", onKeydown);

  function show(next: Shown, shift = false) {
    settled = true;
    shown = selectChip(shown, next, shift);
    refilter();
  }

  function showAll() {
    if (filters.grouped) {
      settled = true;
      shown = new Set();
    }
    refilter();
  }

  function refilter() {
    frozen = null;
    redraw();
    if (keyed) frozen = [...drawn.keys()];
  }

  function menuRows(): HTMLElement[] {
    return Array.from(list.querySelectorAll<HTMLElement>("[data-session], [data-parked], [data-ended]"));
  }

  function navState(): LineNavigationState {
    const groups = (filters.grouped ? offered : []).map((id) => ({
      id,
      title: titleOf(id),
      count: last ? countOf(last, id) : 0,
      active: shown.has(id),
    }));
    const rows = menuRows().map((el, index) => ({
      key: el.dataset.navKey ?? String(index),
      ended: el.hasAttribute("data-ended"),
    }));
    return { groups, rows };
  }

  function applyKeys() {
    element.toggleAttribute("data-keyed", keyed);
    list.querySelectorAll(".digit").forEach((old) => old.remove());
    if (!keyed) {
      chips.keys({});
      return;
    }
    const assigned = api.lineNav?.keys(navState()) ?? {};
    const chipKeys: Partial<Record<Shown, string>> = {};
    for (const one of offered) {
      const key = assigned.groups?.[one];
      if (key) chipKeys[one] = key;
    }
    chips.keys(chipKeys);
    for (const row of menuRows()) {
      const key = row.dataset.navKey ? assigned.rows?.[row.dataset.navKey] : undefined;
      if (key) row.prepend(span(key, "digit"));
    }
  }

  function groupButtons(group: Shown) {
    if (!filters.grouped || !last?.lineButtons?.length || last.loading || last.readProblem || last.readAge !== undefined || !countOf(last, group)) return [];
    return last.lineButtons.filter(button => button.group === group);
  }

  function redraw() {
    if (last) render(last);
  }

  type LineRow = Session | Parked | Gone;
  type PlannedRow = { group: Shown; kind: RowRef["kind"]; item: LineRow };

  function itemOf(line: Line, ref: RowRef): LineRow | undefined {
    if (ref.kind === "session") return line.sessions.find(s => s.sessionId === ref.id);
    if (ref.kind === "expo") return line.expos?.find(s => s.sessionId === ref.id);
    if (ref.kind === "scheduled") return line.scheduled.find(one => one.key === ref.id);
    if (ref.kind === "parked") return line.parked.find(one => one.key === ref.id);
    return line.gone.find(gone => gone.sessionId === ref.id);
  }

  function refsIn(which: Shown): RowRef[] {
    return groupById.get(which)?.rows ?? [];
  }

  function members(line: Line, which: Shown): LineRow[] {
    return refsIn(which).flatMap(ref => {
      const item = itemOf(line, ref);
      return item ? [item] : [];
    });
  }

  function countOf(_line: Line, which: Shown): number {
    return refsIn(which).length;
  }

  function visibleGroups(): Shown[] {
    return filters.grouped && shown.size ? order.filter(group => shown.has(group)) : order;
  }

  function rowKey(item: LineRow): string {
    if ("key" in item) return `parked:${item.key}`;
    if ("seenAt" in item) return `lost:${item.sessionId}`;
    return `session:${item.sessionId}`;
  }

  function planRows(line: Line): Map<string, PlannedRow | undefined> {
    const visible = new Set(visibleGroups());
    const ordered = new Map<string, PlannedRow | undefined>();
    for (const key of frozen ?? []) ordered.set(key, undefined);
    for (const group of frozen ? order : visible) {
      for (const ref of refsIn(group)) {
        const item = itemOf(line, ref);
        if (!item) continue;
        const key = rowKey(item);
        if (ordered.has(key) || (visible.has(group) && filters.matches(item))) ordered.set(key, { group, kind: ref.kind, item });
      }
    }
    const onTop = frozen ? undefined : inlineSenderKey(line, ordered);
    return onTop ? new Map([[onTop, ordered.get(onTop)], ...ordered]) : ordered;
  }

  function senderSession(line: Line): Session | undefined {
    const id = line.onScreen?.sessionId;
    return line.sessions.find(s => s.sessionId === id) ?? line.expos?.find(s => s.sessionId === id);
  }

  function inlineSenderKey(line: Line, plans: ReadonlyMap<string, PlannedRow | undefined>): string | undefined {
    if (line.loading || !line.sender || !line.onScreen || !filters.grouped) return;
    const session = senderSession(line);
    if (!session) return;
    const key = rowKey(session);
    const group = plans.get(key)?.group;
    return group && group === line.sender.inlineGroup && shown.has(group) ? key : undefined;
  }

  function drawRow({ kind, item }: PlannedRow, line: Line): HTMLElement {
    if (kind === "parked") return parkedRow(item as Parked, line.scannedAt);
    if (kind === "scheduled") return wakeRow(item as Parked, line.scannedAt);
    if (kind === "lost") return lostRow(item as Gone, line.scannedAt);
    if (kind === "expo") return expoRow(item as Session, line.scannedAt);
    return row(item as Session, line.scannedAt);
  }

  function follow(line: Line) {
    if (line.loading || keyed || !filters.grouped) return;
    const first = order.find((one) => countOf(line, one) > 0) ?? order[0];
    if (first === undefined) return;
    const [only] = shown;
    const emptied = shown.size === 1 && groupById.get(only)?.leaveWhenEmpty && !countOf(line, only);
    if (!settled || emptied) shown = new Set([first]);
    settled = true;
  }

  function leftBehind(was: HTMLElement): HTMLElement {
    if (was.hasAttribute("data-ended")) return was;
    const el = was.cloneNode(true) as HTMLElement;
    delete el.dataset.session;
    delete el.dataset.parked;
    el.removeAttribute("data-screen");
    el.toggleAttribute("data-ended", true);
    return el;
  }

  function scrollAnchor(next: Map<string, HTMLElement>) {
    if (shown !== drawnGroups || list.scrollTop <= 0) return;
    const viewport = list.getBoundingClientRect();
    for (const [key, row] of drawn) {
      const bounds = row.getBoundingClientRect();
      if (bounds.top >= viewport.bottom) break;
      const replacement = next.get(key);
      if (bounds.bottom > viewport.top && replacement) return { row: replacement, offset: bounds.top - viewport.top };
    }
  }

  function render(line: Line) {
    const active = document.activeElement;
    const focusedAge = active?.tagName === "TIME" ? active.closest<HTMLElement>("[data-nav-key]")?.dataset.navKey : undefined;
    last = line;
    useGroups(line.groups ?? []);
    if (filters.configure(line.lineFilters ?? [])) {
      frozen = null;
      settled = false;
    }
    follow(line);
    chips.set(shown);
    filters.update(() => visibleGroups().flatMap(group => members(line, group)));
    const plans = planRows(line);
    const next = new Map<string, HTMLElement>();
    for (const [key, plan] of plans) {
      const el = plan ? drawRow(plan, line) : leftBehind(drawn.get(key)!);
      el.dataset.navKey = key;
      next.set(key, el);
    }
    const anchor = scrollAnchor(next);

    clock.textContent = line.loading ? "" : time(line.scannedAt);
    clock.toggleAttribute("data-stale", line.readAge !== undefined);
    clock.title = line.readAge === undefined
      ? ""
      : `Passe has not been able to re-read for ${ago(line.readAge)} — everything below is that old`;

    menu.syncGroup(groupButtons);
    const plate = placeSender(line, plans, next);
    screen.toggleAttribute("data-hidden", !plate);
    screen.replaceChildren(...(plate ? [plate] : []));
    for (const group of order) {
      chips.label(group, titleOf(group), line.loading ? undefined : countOf(line, group), groupButtons(group).length > 0);
    }
    const everyRow = new Set(order.flatMap(group => members(line, group)).map(rowKey));
    filters.markAll(line.loading ? undefined : everyRow.size, !filters.narrowed && !(filters.grouped && shown.size));
    offered = filters.grouped ? offeredStates(line) : [];
    chips.offer(offered);

    if (line.readAge === undefined && !line.readProblem) staleBar.toggleAttribute("data-hidden", true);
    else {
      staleBar.textContent = [line.readProblem, line.readAge === undefined ? undefined : `not read for ${ago(line.readAge)} — everything below is that old`].filter(Boolean).join(" · ");
      staleBar.toggleAttribute("data-hidden", false);
    }

    if (frozen) frozen = [...next.keys()];
    drawn = next;
    drawnGroups = shown;

    const any = next.size > 0;
    list.toggleAttribute("data-hidden", !any);
    empty.toggleAttribute("data-hidden", any);
    empty.textContent = emptyMessage(line);
    list.replaceChildren(...next.values());
    applyKeys();
    if (focusedAge) {
      const owner = plate?.dataset.navKey === focusedAge ? plate : next.get(focusedAge);
      owner?.querySelector("time")?.focus({ preventScroll: true });
    }
    if (anchor) {
      const offset = anchor.row.getBoundingClientRect().top - list.getBoundingClientRect().top;
      const shift = offset - anchor.offset;
      if (Math.abs(shift) >= 1) list.scrollTop += shift;
    }
  }

  function emptyMessage(line: Line): string {
    if (line.loading) return "loading sessions…";
    if (filters.narrowed) return "no sessions match these filters";
    if (!filters.grouped || !shown.size) return "no sessions";
    const [group] = shown;
    return shown.size === 1 ? groupById.get(group)?.empty ?? "no sessions" : "no sessions in these groups";
  }

  function placeSender(line: Line, plans: ReturnType<typeof planRows>, rows: Map<string, HTMLElement>): HTMLElement | undefined {
    const { sender, onScreen } = line;
    if (line.loading || !sender || !onScreen) return;
    const session = senderSession(line);
    if (!session) return unknownPlate(sender.label, onScreen.task);

    const inline = inlineSenderKey(line, plans);
    if (inline) {
      rows.get(inline)!.setAttribute("data-screen", "");
      return;
    }
    const plate = row(session, line.scannedAt, sender.label);
    plate.dataset.navKey = rowKey(session);
    return plate;
  }

  function unknownPlate(label: string, task?: string): HTMLElement {
    const el = document.createElement("div");
    el.className = "plate";
    el.setAttribute("data-unknown", "");
    const top = document.createElement("div");
    top.className = "top";
    top.append(span("an unknown session", "what"));
    const said = span(label, "showing");
    if (task) said.title = task;
    el.append(top, said);
    return el;
  }

  function offeredStates(line: Line): Shown[] {
    if (line.loading) return order;
    return order.filter((one) => shown.has(one) || countOf(line, one) > 0);
  }

  function row(session: Session, now: number, showing?: string): HTMLElement {
    const el = document.createElement("div");
    el.className = showing ? "plate" : "row";
    el.style.color = colours[session.bucket];
    el.dataset.session = session.sessionId;

    const body = document.createElement("div");
    body.className = "body";

    const top = document.createElement("div");
    top.className = "top";
    const what = span(rowTitle(session), "what");
    what.title = session.expo?.dir ?? session.cwd;
    const plugin = profile(session.agent);
    if (plugin?.badge && !session.driver && session.status !== "starting" && session.status !== "unseen") top.append(harnessMark(plugin));
    const maker = makerOf(session.model, session.provider, session.agent);
    if (maker) top.append(makerMark(maker));
    top.append(what);
    if (session.since !== undefined) top.append(relativeTime(session.since, now).element);

    const meta = document.createElement("div");
    meta.className = "meta";
    if (session.repo) meta.append(span(session.repo, "repo"));
    if (session.named || session.expo?.task) meta.append(span(session.worktree, "tree"));
    for (const pr of session.prs ?? (session.pr ? [session.pr] : [])) meta.append(link(`#${pr.number}`, "pr", pr.url));
    if (session.ticket) meta.append(link(session.ticket.key, "ticket", session.ticket.url));
    if (session.context !== undefined) {
      const full = span(`${Math.round(session.context / 1000)}k`, "full");
      if (session.tooFull) full.classList.add("brim");
      meta.append(full);
    }
    const runs = rig(session.model, session.effort);
    if (runs) meta.append(span(runs, "rig"));
    if (session.first) meta.append(span("first", "first"));

    body.append(top);
    const icon = statusIconOf(session);
    if (icon) {
      const metaLine = document.createElement("div");
      metaLine.className = "meta-line";
      if (meta.children.length > 0) metaLine.append(meta);
      metaLine.append(statusMark(icon));
      body.append(metaLine);
    } else if (meta.children.length > 0) body.append(meta);
    if (session.workflow) {
      const w = session.workflow;
      const phase = `${w.name} · ${w.phase}`;
      body.append(span(w.status === "running" ? phase : `${phase} · ${w.status}`, "detail"));
      if (w.why) body.append(span(w.why, "words"));
    }
    const idle = session.bucket === "idle" && session.detail === idleDetail;
    const repeated = showing && session.request && session.detail === requestDetail(session.request.document);
    if (!idle && !repeated && !iconSaysAll(session)) body.append(span(session.detail, "detail"));
    if (showing) body.append(span(showing, "showing"));
    if (session.bucket === "noWindow") body.append(stray(session));

    el.append(body);
    if (!session.address) el.setAttribute("data-dead", "");
    el.addEventListener("click", () => {
      if (session.address) api.focus(session.address);
    });
    el.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      void menu.open(session.sessionId, { x: e.clientX, y: e.clientY });
    });
    return el;
  }

  function link(label: string, kind: "pr" | "ticket", url: string): HTMLElement {
    const el = span(label, `${kind} ref link`);
    el.title = url;
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      api.openUrl(url);
    });
    return el;
  }

  function stray(session: Session): HTMLElement {
    const acts = document.createElement("div");
    acts.className = "acts";
    acts.addEventListener("click", (e) => e.stopPropagation());

    if (ended === session.sessionId) {
      acts.append(span("ending it…", "doing"));
      return acts;
    }
    if (revived === session.sessionId) {
      acts.append(span("bringing it back…", "doing"));
      return acts;
    }

    if (reviving === session.sessionId) {
      acts.append(span(`stop pid ${session.pid} and resume it in a new pane?`, "found"));
      const go = span("bring it back", "action");
      go.addEventListener("click", async () => {
        reviving = null;
        revived = session.sessionId;
        redraw();
        const done = await api.reviveStray(session.sessionId);
        revived = null;
        if (!done.ok) say(done.why, true);
        else say(done.note);
        redraw();
      });
      const keep = span("leave it", "action soft");
      keep.addEventListener("click", () => {
        reviving = null;
        redraw();
      });
      acts.append(go, keep);
      return acts;
    }

    if (ending !== session.sessionId) {
      const back = span("bring it back", "action");
      back.title = "Stop this process and resume its conversation in a new pane";
      back.addEventListener("click", () => {
        reviving = session.sessionId;
        say("");
        redraw();
      });
      const start = span("end it", "action");
      start.title = "Stop the process this row is left over from. Its conversation stays on disk";
      start.addEventListener("click", () => {
        ending = session.sessionId;
        say("");
        redraw();
      });
      acts.append(back, start);
      return acts;
    }

    acts.append(span(`stop pid ${session.pid}? the worktree and the conversation stay`, "found"));
    const go = span("end it", "action");
    go.addEventListener("click", async () => {
      ending = null;
      ended = session.sessionId;
      redraw();
      const done = await api.endStray(session.sessionId);
      ended = null;
      if (!done.ok) say(done.why, true);
      else say(done.note);
      redraw();
    });
    const keep = span("leave it", "action soft");
    keep.addEventListener("click", () => {
      ending = null;
      redraw();
    });
    acts.append(go, keep);
    return acts;
  }


  function parkedBody(one: Parked, now: number, labelParked = false): HTMLElement {
    const body = document.createElement("div");
    body.className = "body";

    const top = document.createElement("div");
    top.className = "top";
    const maker = makerOf(one.model, one.provider, one.agent);
    if (maker) top.append(makerMark(maker));
    top.append(span(rowTitle(one), "what"));
    if (one.parkedAt !== undefined) top.append(relativeTime(one.parkedAt, now).element);
    body.append(top);

    const meta = document.createElement("div");
    meta.className = "meta";
    if (one.repo) meta.append(span(one.repo, "repo"));
    if (labelParked) meta.append(span("parked", "parked-state"));
    for (const pr of one.prs ?? (one.pr ? [one.pr] : [])) meta.append(link(`#${pr.number}`, "pr", pr.url));
    if (one.ticket) meta.append(link(one.ticket.key, "ticket", one.ticket.url));
    if (one.workflowPhase) meta.append(span(one.workflowPhase, "workflow-phase"));
    if (meta.children.length > 0) body.append(meta);
    return body;
  }

  function parkedRow(one: Parked, now: number): HTMLElement {
    const el = document.createElement("div");
    el.className = "row parked";
    el.title = one.cwd;
    el.dataset.parked = one.key;

    const parkedOnly = filters.grouped && shown.size === 1 && shown.has("parked");
    const body = parkedBody(one, now, !parkedOnly && !!one.note);
    body.append(one.note ? span(one.note, "words") : span("parked without a note", "detail"));

    el.append(body);
    el.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      void menu.openParked(one.key, { x: event.clientX, y: event.clientY });
    });
    return el;
  }


  function wakeRow(one: Parked, now: number): HTMLElement {
    const el = document.createElement("div");
    el.className = "row wake";
    el.title = one.cwd;
    el.dataset.parked = one.key;
    if (one.readyAt !== undefined) {
      el.setAttribute("data-ready", "");
      el.addEventListener("click", () => api.askWake());
    }

    const body = parkedBody(one, now);
    body.append(span(one.waitText ?? "", "detail"));
    if (one.waitStalled) body.append(span(one.waitStalled, "stalled"));

    el.append(body);
    el.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      void menu.openParked(one.key, { x: event.clientX, y: event.clientY });
    });
    return el;
  }


  function expoRow(expo: Session, now: number): HTMLElement {
    const el = document.createElement("div");
    el.className = "row expo";
    el.dataset.session = expo.sessionId;
    if (expo.expo?.unrouted) el.setAttribute("data-unrouted", "");

    const body = document.createElement("div");
    body.className = "body";
    const top = document.createElement("div");
    top.className = "top";
    const what = span(rowTitle(expo), "what");
    what.title = expo.expo?.dir ?? expo.cwd;
    top.append(what);
    if (expo.since !== undefined) top.append(relativeTime(expo.since, now).element);
    body.append(top);
    body.append(span(expo.expo?.unrouted ? "not routed — see failed.md" : expo.detail, "detail"));
    el.append(body);

    if (!expo.address) el.setAttribute("data-dead", "");
    el.addEventListener("click", () => {
      if (expo.address) api.focus(expo.address);
    });
    el.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      void menu.open(expo.sessionId, { x: e.clientX, y: e.clientY });
    });
    return el;
  }


  function lostRow(gone: Gone, now: number): HTMLElement {
    const el = document.createElement("div");
    el.className = "row lost";
    el.title = gone.cwd;

    const body = document.createElement("div");
    body.className = "body";

    const top = document.createElement("div");
    top.className = "top";
    const maker = makerOf(gone.model, gone.provider, gone.agent);
    if (maker) top.append(makerMark(maker));
    top.append(span(rowTitle(gone), "what"));
    top.append(relativeTime(gone.seenAt, now).element);
    body.append(top);
    if (gone.repo) {
      const meta = document.createElement("div");
      meta.className = "meta";
      meta.append(span(gone.repo, "repo"));
      body.append(meta);
    }

    const detail = document.createElement("div");
    detail.className = "detail";
    detail.textContent = gone.went ?? `${was(gone.status)} when it went`;

    const acts = document.createElement("div");
    acts.className = "acts";
    const back = span("bring it back", "action");
    back.addEventListener("click", () => api.restore(gone.sessionId));
    const drop = span("forget", "action soft");
    drop.title = "Stop offering this one. The conversation stays on disk either way.";
    drop.addEventListener("click", () => api.forget(gone.sessionId));
    acts.append(back, drop);

    body.append(detail);
    if (gone.why) body.append(span(`could not reopen: ${gone.why}`, "why warning"));
    if (!gone.hostNotice) body.append(acts);

    el.append(body);
    return el;
  }

  function was(status: string): string {
    if (status === "busy") return "mid-turn";
    if (status === "shell") return "in a shell call";
    if (status === "waiting") return "waiting on you";
    if (status === "idle") return "between turns";
    if (status === "starting") return "still starting up";
    return status;
  }

  function span(text: string, className?: string): HTMLElement {
    const el = document.createElement("span");
    if (className) el.className = className;
    el.textContent = text;
    return el;
  }

  function time(at: number): string {
    return new Date(at).toTimeString().slice(0, 8);
  }

  return () => {
    for (const stop of stops) stop();
    document.removeEventListener("keydown", onKeydown);
    if (menu.isOpen()) menu.close();
    menu.dispose();
    element.replaceChildren();
  };
};
