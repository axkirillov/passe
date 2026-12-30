import { ago, rig } from "../../ui/src/say.ts";
import { relativeTime } from "../../ui/src/relative-time.ts";
import { createLineMenu } from "./menu.ts";
import { profile } from "../../src/harness-models.ts";
import { makerMark, makerOf, harnessMark } from "../../ui/src/maker.ts";
import { briefDetail, idleDetail, requestDetail } from "../../src/line-detail.ts";
import { createChips, selectChip } from "./chips.ts";
import { createFilterBar } from "./filter-bar.ts";
import { titleOf } from "./titles.ts";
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
  type LineRow = Session | Parked | Gone;
  type PlannedRow = { group: Shown; kind: RowRef["kind"]; item: LineRow };
  type Block = { group?: Shown; rows: Map<string, PlannedRow | undefined> };
  type Laid = { group?: Shown; keys: string[] };
  type Look = { open: boolean; showing?: string; changed?: string };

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
  let shown = new Set<Shown>();
  const folds = new Map<Shown, boolean>();
  const spread = new Set<string>();
  let groupById = new Map<string, Group>();
  let order: Shown[] = [];
  let offered: Shown[] = [];
  const menu = createLineMenu(
    (id) => last?.sessions.find(session => session.sessionId === id) ?? last?.expos?.find(expo => expo.sessionId === id),
    (key) => last?.scheduled.find(one => one.key === key) ?? last?.parked.find(parked => parked.key === key),
    say,
    api,
  );

  let keyed = false;
  let laid: Laid[] = [];
  let frozen: Laid[] | null = null;
  let drawn = new Map<string, HTMLElement>();
  let drawnGroups: ReadonlySet<Shown> | undefined;

  const filters = createFilterBar(filterBar, groupHost, refilter);
  let chips = createChips<Shown>(groupHost, [], {}, show, openGroupMenu);
  chips.set(shown);

  function openGroupMenu(group: Shown, at: { x: number; y: number }) {
    menu.openGroup(groupTitle(group), groupButtons(group), at);
  }

  function groupTitle(group: Shown): string {
    return groupById.get(group)?.title ?? group;
  }

  function useGroups(next: Group[]) {
    const ids = next.map(group => group.id);
    groupById = new Map(next.map(group => [group.id, group]));
    if (ids.join("\0") === order.join("\0")) return;
    order = ids;
    chips.dispose();
    chips = createChips<Shown>(groupHost, ids, Object.fromEntries(next.map(group => [group.id, group.title])), show, openGroupMenu);
    shown = new Set([...shown].filter(id => groupById.has(id)));
  }

  const stops = [api.onLine(render)];
  stops.push(api.onKeys((on) => {
    keyed = on;
    refilter();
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
      const group = keyedGroups().find(id => id === action.id);
      if (group && filters.grouped) show(group);
      else if (group) fold(group);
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
    shown = selectChip(shown, next, shift);
    refilter();
  }

  function foldable(): boolean {
    return !filters.narrowed && !(filters.grouped && shown.size);
  }

  function isOpen(group: Shown): boolean {
    return !foldable() || !(folds.get(group) ?? groupById.get(group)?.folded);
  }

  function fold(group: Shown) {
    folds.set(group, isOpen(group));
    drawnGroups = undefined;
    refilter();
  }

  function refilter() {
    frozen = null;
    redraw();
    if (keyed) frozen = laid;
  }

  function menuRows(): HTMLElement[] {
    return Array.from(list.querySelectorAll<HTMLElement>("[data-session], [data-parked], [data-ended]"));
  }

  function keyedGroups(): Shown[] {
    if (filters.grouped) return offered;
    return foldable() ? laid.flatMap(({ group }) => group === undefined ? [] : [group]) : [];
  }

  function navState(): LineNavigationState {
    const groups = keyedGroups().map((id) => ({
      id,
      title: groupTitle(id),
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
    list.querySelectorAll(".digit, .chip-key").forEach((old) => old.remove());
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
    if (!filters.grouped) for (const heading of Array.from(list.querySelectorAll<HTMLElement>(".group"))) {
      const key = heading.dataset.state && assigned.groups?.[heading.dataset.state];
      if (key) heading.prepend(span(key, "chip-key"));
    }
    for (const row of menuRows()) {
      const key = row.dataset.navKey ? assigned.rows?.[row.dataset.navKey] : undefined;
      if (key) row.prepend(span(key, "digit"));
    }
  }

  function groupButtons(group: Shown) {
    if (!last?.lineButtons?.length || last.loading || last.readProblem || last.readAge !== undefined || !countOf(last, group)) return [];
    return last.lineButtons.filter(button => button.group === group);
  }

  function redraw() {
    if (last) render(last);
  }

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

  function matching(line: Line, group: Shown): LineRow[] {
    return members(line, group).filter(item => filters.matches(item));
  }

  function planBlocks(line: Line): Block[] {
    const visible = visibleGroups();
    const blocks: Block[] = (frozen ?? visible.map((group): Laid => ({ group, keys: [] })))
      .map(({ group, keys }) => ({ group, rows: new Map(keys.map(key => [key, undefined])) }));
    const homes = new Map(blocks.flatMap(block => [...block.rows.keys()].map(key => [key, block] as const)));
    let arrivals = frozen ? blocks.find(block => block.group === undefined) : undefined;
    for (const group of frozen ? order : visible) {
      const joins = visible.includes(group) && isOpen(group);
      for (const ref of refsIn(group)) {
        const item = itemOf(line, ref);
        if (!item) continue;
        const key = rowKey(item);
        let home = homes.get(key);
        if (!home) {
          if (!joins || !filters.matches(item)) continue;
          if (!frozen) home = blocks.find(block => block.group === group)!;
          else {
            if (!arrivals) blocks.push(arrivals = { rows: new Map() });
            home = arrivals;
          }
          homes.set(key, home);
        }
        home.rows.set(key, { group, kind: ref.kind, item });
      }
    }
    return frozen ? blocks : blocks.filter(({ group }) => matching(line, group!).length > 0);
  }

  function senderSession(line: Line): Session | undefined {
    const id = line.onScreen?.sessionId;
    return line.sessions.find(s => s.sessionId === id) ?? line.expos?.find(s => s.sessionId === id);
  }

  function inlineSenderKey(line: Line, blocks: readonly Block[]): string | undefined {
    if (line.loading || !line.sender?.inlineGroup || !line.onScreen) return;
    const session = senderSession(line);
    if (!session) return;
    const key = rowKey(session);
    const block = blocks.find(({ rows }) => rows.has(key));
    const plan = block?.rows.get(key);
    if (!block || plan?.group !== line.sender.inlineGroup) return;
    if (!frozen) block.rows = new Map([[key, plan], ...block.rows]);
    return key;
  }

  function drawRow({ kind, item }: PlannedRow, now: number, look: Look): HTMLElement {
    if (kind === "parked") return parkedRow(item as Parked, now, look);
    if (kind === "scheduled") return wakeRow(item as Parked, now, look);
    if (kind === "lost") return lostRow(item as Gone, now, look);
    if (kind === "expo") return expoRow(item as Session, now, look);
    return row(item as Session, now, look);
  }

  function follow(line: Line) {
    if (line.loading || keyed || shown.size !== 1) return;
    const [only] = shown;
    if (groupById.get(only)?.leaveWhenEmpty && !countOf(line, only)) shown = new Set();
  }

  function heading(group: Shown, line: Line): HTMLElement {
    const inside = matching(line, group);
    const open = isOpen(group);
    const el: HTMLElement = document.createElement(foldable() ? "button" : "div");
    el.className = "group";
    el.dataset.state = group;
    el.append(span(groupTitle(group), "group-name"), span(String(inside.length), "n"));
    if (!open) el.append(...newsIn(inside));
    if (foldable()) {
      el.setAttribute("type", "button");
      el.setAttribute("aria-expanded", String(open));
      el.append(span("›", "chevron"));
      el.addEventListener("click", () => fold(group));
    }
    if (groupButtons(group).length) {
      el.title = "Right-click for group actions.";
      el.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        openGroupMenu(group, { x: event.clientX, y: event.clientY });
      });
    }
    return el;
  }

  function newsIn(inside: LineRow[]): HTMLElement[] {
    const waits = inside.filter((item): item is Parked => "waitGroup" in item);
    const ready = waits.filter(one => one.readyAt !== undefined).length;
    const overdue = waits.filter(one => one.waitStalled).length;
    return [
      ...(ready ? [span(`${ready} ready to wake`, "news")] : []),
      ...(overdue ? [span(`${overdue} overdue`, "news overdue")] : []),
    ];
  }

  function arrivalsHeading(): HTMLElement {
    const el = document.createElement("div");
    el.className = "group";
    el.append(span("new", "group-name"));
    return el;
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
    const focusedGroup = active instanceof HTMLElement && active.className === "group" ? active.dataset.state : undefined;
    last = line;
    useGroups(line.groups ?? []);
    if (filters.configure(line.lineFilters ?? [])) frozen = null;
    follow(line);
    chips.set(shown);
    filters.update(() => visibleGroups().flatMap(group => members(line, group)));
    const blocks = planBlocks(line);
    const inline = inlineSenderKey(line, blocks);
    const headed = !(filters.grouped && shown.size === 1);
    const next = new Map<string, HTMLElement>();
    const content: HTMLElement[] = [];
    for (const { group, rows } of blocks) {
      if (headed) content.push(group === undefined ? arrivalsHeading() : heading(group, line));
      for (const [key, plan] of rows) {
        const changed = plan && group !== undefined && plan.group !== group ? `moved to ${groupTitle(plan.group)}` : undefined;
        const el = plan ? drawRow(plan, line.scannedAt, { open: key === inline, changed }) : leftBehind(drawn.get(key)!);
        el.dataset.navKey = key;
        next.set(key, el);
        content.push(el);
      }
    }
    const anchor = scrollAnchor(next);

    clock.textContent = line.loading ? "" : time(line.scannedAt);
    clock.toggleAttribute("data-stale", line.readAge !== undefined);
    clock.title = line.readAge === undefined
      ? ""
      : `Passe has not been able to re-read for ${ago(line.readAge)} — everything below is that old`;

    menu.syncGroup(groupButtons);
    const plate = inline ? undefined : plateOf(line);
    screen.toggleAttribute("data-hidden", !plate);
    screen.replaceChildren(...(plate ? [plate] : []));
    for (const group of order) {
      const words = line.loading ? groupTitle(group) : `${groupTitle(group)} ${countOf(line, group)}`;
      chips.label(group, words, groupButtons(group).length > 0);
    }
    offered = filters.grouped ? offeredStates(line) : [];
    chips.offer(offered);

    if (line.readAge === undefined && !line.readProblem) staleBar.toggleAttribute("data-hidden", true);
    else {
      staleBar.textContent = [line.readProblem, line.readAge === undefined ? undefined : `not read for ${ago(line.readAge)} — everything below is that old`].filter(Boolean).join(" · ");
      staleBar.toggleAttribute("data-hidden", false);
    }

    laid = blocks.map(({ group, rows }) => ({ group, keys: [...rows.keys()] }));
    if (frozen) frozen = laid;
    drawn = next;
    drawnGroups = shown;

    const any = content.length > 0;
    list.toggleAttribute("data-hidden", !any);
    empty.toggleAttribute("data-hidden", any);
    empty.textContent = emptyMessage(line);
    list.replaceChildren(...content);
    applyKeys();
    if (focusedAge) {
      const owner = plate?.dataset.navKey === focusedAge ? plate : next.get(focusedAge);
      owner?.querySelector("time")?.focus({ preventScroll: true });
    }
    if (focusedGroup) content.find(el => el.className === "group" && el.dataset.state === focusedGroup)?.focus({ preventScroll: true });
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

  function plateOf(line: Line): HTMLElement | undefined {
    const { sender, onScreen } = line;
    if (line.loading || !sender || !onScreen) return;
    const session = senderSession(line);
    if (!session) return unknownPlate(sender.label, onScreen.task);
    const plate = row(session, line.scannedAt, { open: true, showing: sender.label });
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

  function row(session: Session, now: number, look: Look): HTMLElement {
    const el = document.createElement("div");
    el.className = look.showing ? "plate" : "row";
    el.style.color = colours[session.bucket];
    el.dataset.session = session.sessionId;
    if (look.open && !look.showing) el.setAttribute("data-screen", "");

    const marks: HTMLElement[] = [];
    const plugin = profile(session.agent);
    if (plugin?.badge && !session.driver && session.status !== "starting" && session.status !== "unseen") marks.push(harnessMark(plugin));
    const maker = makerOf(session.model, session.provider, session.agent);
    if (maker) marks.push(makerMark(maker));
    const title = span(titleOf(session), "what");
    title.title = session.expo?.dir ?? session.cwd;

    const body = document.createElement("div");
    body.className = "body";
    body.append(topLine([...marks, title], session.since, now), ...(look.open ? fullFacts(session, look) : briefFacts(session, look)));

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

  function topLine(parts: HTMLElement[], since: number | undefined, now: number): HTMLElement {
    const top = document.createElement("div");
    top.className = "top";
    top.append(...parts);
    if (since !== undefined) top.append(relativeTime(since, now).element);
    return top;
  }

  function fullFacts(session: Session, { showing, changed }: Look): HTMLElement[] {
    const facts: HTMLElement[] = [];
    if (changed) facts.push(span(changed, "changed"));
    if (session.repo) facts.push(span(session.repo, "repo"));
    if (session.named || session.expo?.task) facts.push(span(session.worktree, "tree"));
    facts.push(...linksOf(session));
    if (session.context !== undefined) facts.push(contextOf(session));
    const runs = rig(session.model, session.effort);
    if (runs) facts.push(span(runs, "rig"));
    if (session.first) facts.push(span("first", "first"));

    const lines: HTMLElement[] = [];
    if (facts.length) {
      const meta = document.createElement("div");
      meta.className = "meta";
      meta.append(...facts);
      lines.push(meta);
    }
    if (session.workflow) {
      lines.push(span(workflowText(session.workflow), "detail"));
      if (session.workflow.why) lines.push(span(session.workflow.why, "words"));
    }
    const idle = session.bucket === "idle" && session.detail === idleDetail;
    const repeated = showing && session.request && session.detail === requestDetail(session.request.document);
    if (!idle && !repeated) lines.push(span(session.detail, "detail"));
    if (showing) lines.push(span(showing, "showing"));
    if (session.bucket === "noWindow") lines.push(stray(session));
    return lines;
  }

  function briefFacts(session: Session, { changed }: Look): HTMLElement[] {
    const facts: HTMLElement[] = [];
    if (changed) facts.push(span(changed, "changed"));
    if (session.repo) facts.push(span(session.repo, "repo"));
    facts.push(...linksOf(session, session.sessionId));
    if (session.tooFull && session.context !== undefined) facts.push(contextOf(session));
    const { workflow } = session;
    const said = briefDetail(session.bucket, session.detail);
    const blocked = workflow?.status === "blocked";
    if (workflow && (blocked || !said)) facts.push(span(workflowText(workflow), blocked ? "workflow blocked" : "workflow"));
    if (said) facts.push(span(said, "detail"));

    const answering = [ending, ended, reviving, revived].includes(session.sessionId);
    const acts = session.bucket === "noWindow" ? stray(session) : undefined;
    if (acts && !answering) facts.push(acts);
    const line = brief(session.sessionId, facts, [
      session.named || session.expo?.task ? session.worktree : "",
      workflow ? [workflowText(workflow), workflow.why].filter(Boolean).join(": ") : "",
      session.bucket === "idle" && !said ? "" : session.detail,
      [session.context === undefined ? "" : `${thousands(session.context)} context`, rig(session.model, session.effort)].filter(Boolean).join(" · "),
      session.first ? "requests first" : "",
    ]);
    return [...line, ...(acts && answering ? [acts] : [])];
  }

  function brief(id: string, facts: HTMLElement[], more: string[]): HTMLElement[] {
    if (!facts.length) return [];
    const line = document.createElement("div");
    line.className = "meta brief";
    line.toggleAttribute("data-spread", spread.has(id));
    line.title = more.filter(Boolean).join("\n");
    line.append(...facts);
    return [line];
  }

  function workflowText({ name, phase, status }: NonNullable<Session["workflow"]>): string {
    return [name, phase, status === "running" ? "" : status].filter(Boolean).join(" · ");
  }

  function thousands(tokens: number): string {
    return `${Math.round(tokens / 1000)}k`;
  }

  function contextOf(session: Session): HTMLElement {
    return span(thousands(session.context!), session.tooFull ? "full brim" : "full");
  }

  function prsOf({ pr, prs }: Pick<Session, "pr" | "prs">) {
    return prs ?? (pr ? [pr] : []);
  }

  function linksOf(item: Pick<Session, "pr" | "prs" | "ticket">, id?: string): HTMLElement[] {
    const prs = prsOf(item);
    const all = id === undefined || spread.has(id);
    const links = prs.slice(0, all ? undefined : 1).map(pr => link(`#${pr.number}`, "pr", pr.url));
    if (id !== undefined && prs.length > 1) links.push(spreader(id, all ? "fewer" : `+${prs.length - 1}`));
    if (item.ticket) links.push(link(item.ticket.key, "ticket", item.ticket.url));
    return links;
  }

  function spreader(id: string, label: string): HTMLElement {
    const el = span(label, "more action soft");
    el.title = label === "fewer" ? "Show only the first pull request" : "Show every pull request";
    el.addEventListener("click", (event) => {
      event.stopPropagation();
      if (!spread.delete(id)) spread.add(id);
      redraw();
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

  function parkedBody(one: Parked, now: number, look: Look, words: HTMLElement[], more: string[]): HTMLElement {
    const body = document.createElement("div");
    body.className = "body";
    const maker = makerOf(one.model, one.provider, one.agent);
    body.append(topLine([...(maker ? [makerMark(maker)] : []), span(titleOf(one), "what")], one.parkedAt, now));

    const facts: HTMLElement[] = [];
    if (look.changed) facts.push(span(look.changed, "changed"));
    if (one.repo) facts.push(span(one.repo, "repo"));
    facts.push(...linksOf(one, one.key));
    if (one.workflowPhase) facts.push(span(one.workflowPhase, "workflow-phase"));
    body.append(...brief(one.key, [...facts, ...words], more));
    return body;
  }

  function parkedRow(one: Parked, now: number, look: Look): HTMLElement {
    const el = document.createElement("div");
    el.className = "row parked";
    el.title = one.cwd;
    el.dataset.parked = one.key;
    el.append(parkedBody(one, now, look, one.note ? [span(one.note, "words")] : [], [one.note ?? ""]));
    el.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      void menu.openParked(one.key, { x: event.clientX, y: event.clientY });
    });
    return el;
  }

  function wakeRow(one: Parked, now: number, look: Look): HTMLElement {
    const el = document.createElement("div");
    el.className = "row wake";
    el.title = one.cwd;
    el.dataset.parked = one.key;
    if (one.readyAt !== undefined) {
      el.setAttribute("data-ready", "");
      el.addEventListener("click", () => api.askWake());
    }

    const words = [span(one.waitText ?? "", "detail")];
    if (one.waitStalled) words.push(span(one.waitStalled, "stalled"));
    el.append(parkedBody(one, now, look, words, [one.waitText ?? "", one.waitStalled ?? ""]));
    el.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      void menu.openParked(one.key, { x: event.clientX, y: event.clientY });
    });
    return el;
  }

  function expoRow(expo: Session, now: number, look: Look): HTMLElement {
    const el = document.createElement("div");
    el.className = "row expo";
    el.dataset.session = expo.sessionId;
    if (look.open) el.setAttribute("data-screen", "");
    if (expo.expo?.unrouted) el.setAttribute("data-unrouted", "");

    const title = span(titleOf(expo), "what");
    title.title = expo.expo?.dir ?? expo.cwd;
    const body = document.createElement("div");
    body.className = "body";
    const said = expo.expo?.unrouted ? "not routed — see failed.md" : expo.detail;
    body.append(topLine([title], expo.since, now));
    if (look.open) body.append(span(said, "detail"));
    else body.append(...brief(expo.sessionId, [...(look.changed ? [span(look.changed, "changed")] : []), span(said, "detail")], [said]));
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

  function lostRow(gone: Gone, now: number, look: Look): HTMLElement {
    const el = document.createElement("div");
    el.className = "row lost";
    el.title = gone.cwd;

    const body = document.createElement("div");
    body.className = "body";
    const maker = makerOf(gone.model, gone.provider, gone.agent);
    body.append(topLine([...(maker ? [makerMark(maker)] : []), span(titleOf(gone), "what")], gone.seenAt, now));

    const facts: HTMLElement[] = [];
    if (look.changed) facts.push(span(look.changed, "changed"));
    if (gone.repo) facts.push(span(gone.repo, "repo"));
    const went = gone.went ?? `${was(gone.status)} when it went`;
    const failed = gone.why ? `could not reopen: ${gone.why}` : "";
    facts.push(failed ? span(failed, "why warning") : span(went, "detail"));
    if (!gone.hostNotice) {
      const acts = document.createElement("div");
      acts.className = "acts";
      const back = span("bring it back", "action");
      back.addEventListener("click", () => api.restore(gone.sessionId));
      const drop = span("forget", "action soft");
      drop.title = "Stop offering this one. The conversation stays on disk either way.";
      drop.addEventListener("click", () => api.forget(gone.sessionId));
      acts.append(back, drop);
      facts.push(acts);
    }
    body.append(...brief(gone.sessionId, facts, [failed, went]));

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
