import { ago, rig } from "./say.ts";
import { createLineMenu } from "./menu.ts";
import { profile } from "../../src/harness-models.ts";
import { makerMark, makerOf, harnessMark } from "./maker.ts";
import { idleDetail, relayDetail } from "../../src/line-detail.ts";
import type { LineWaitGroup } from "../../src/line.ts";
import { createChips, selectChip } from "./chips.ts";
import { createFilterBar } from "./filter-bar.ts";

const colours: Record<Bucket, string> = {
  needsYou: "var(--needs)",
  idle: "var(--idle)",
  working: "var(--working)",
  noWindow: "var(--danger)",
};
type CoreGroup = "relay" | "working" | "parked" | "promptUp" | "idle" | "expos" | "noWindow" | "lost";
type Shown = string;
const coreTitle: Record<CoreGroup, string> = {
  relay: "relay",
  working: "working",
  parked: "parked",
  promptUp: "prompt up",
  idle: "idle",
  expos: "expos",
  noWindow: "no window",
  lost: "lost",
};
const coreNothing: Record<CoreGroup, string> = {
  relay: "nothing on a relay",
  working: "nothing working",
  parked: "nothing parked",
  promptUp: "nothing with its prompt up",
  idle: "nothing idle",
  expos: "no expos",
  noWindow: "nothing without a window",
  lost: "nothing lost",
};
let waitGroups: LineWaitGroup[] = [];
let shownOrder: Shown[] = groupOrder(waitGroups);
let shownTitle: Record<Shown, string> = groupTitles(waitGroups);

function groupOrder(waits: readonly LineWaitGroup[]): Shown[] {
  return ["relay", "working", ...waits.map(group => group.id), "parked", "promptUp", "idle", "expos", "noWindow", "lost"];
}

function groupTitles(waits: readonly LineWaitGroup[]): Record<Shown, string> {
  return { ...coreTitle, ...Object.fromEntries(waits.map(group => [group.id, group.title])) };
}

function isCore(group: Shown): group is CoreGroup {
  return group in coreTitle;
}

function nothingShown(group: Shown): string {
  return isCore(group) ? coreNothing[group] : `nothing ${shownTitle[group] ?? group}`;
}

function takeWaitGroups(line: Line): boolean {
  const next = line.waitGroups ?? [];
  if (JSON.stringify(next) === JSON.stringify(waitGroups)) return false;
  waitGroups = next;
  shownOrder = groupOrder(next);
  shownTitle = groupTitles(next);
  chips.reset(shownOrder, shownTitle);
  for (const group of [...shown]) if (!shownOrder.includes(group)) shown.delete(group);
  return true;
}

const clock = document.getElementById("clock")!;
const list = document.getElementById("list")!;
const screen = document.getElementById("screen")!;
const empty = document.getElementById("empty")!;

const staleBar = document.createElement("div");
staleBar.id = "stale";
staleBar.className = "warning";
staleBar.toggleAttribute("data-hidden", true);

list.before(staleBar);
const say = (words: string, bad = false) => passe.notify(words, bad);

let ending: string | null = null;
let ended: string | null = null;
let reviving: string | null = null;
let revived: string | null = null;
let last: Line | null = null;
let shown = new Set<Shown>(["working"]);
let offered: Shown[] = shownOrder;
let settled = false;
const menu = createLineMenu(
  (id) => last?.sessions.find(session => session.sessionId === id) ?? last?.expos?.find(expo => expo.sessionId === id),
  (key) => last?.scheduled.find(one => one.key === key) ?? last?.parked.find(parked => parked.key === key),
  say,
  () => { if (keyed) passe.releaseKeys(); },
);

let keyed = false;
let frozen: string[] | null = null;
let drawn = new Map<string, HTMLElement>();
let drawnGroups: ReadonlySet<Shown> | undefined;

const groupHost = document.getElementById("filter")!;
const filters = createFilterBar(document.getElementById("filter-bar")!, groupHost, refilter);
const chips = createChips(groupHost, shownOrder, shownTitle, show, (group, at) => {
  menu.openGroup(shownTitle[group], groupButtons(group), at);
});
chips.set(shown);

passe.onLine(render);
passe.onKeys((on) => {
  keyed = on;
  frozen = null;
  redraw();
  if (keyed) frozen = [...drawn.keys()];
});
document.addEventListener("keydown", (event) => {
  if (!keyed || event.defaultPrevented || menu.isOpen()) return;
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  const action = passe.lineNav?.press({ key: event.key, shift: event.shiftKey }, navState()) ?? { kind: "none" };
  if (action.kind === "none") {
    if (event.key === "Escape") {
      event.preventDefault();
      passe.releaseKeys();
    }
    return;
  }
  event.preventDefault();
  if (event.repeat && action.kind !== "release") return;
  if (action.kind === "release") {
    passe.releaseKeys();
    return;
  }
  if (action.kind === "group") {
    const group = offered.find(id => id === action.id);
    if (group && (shown.size !== 1 || !shown.has(group))) show(group);
    if (action.release) passe.releaseKeys();
    return;
  }
  const row = menuRows().find((el) => el.dataset.navKey === action.key);
  if (!row || row.hasAttribute("data-ended")) return;
  row.scrollIntoView({ block: "nearest" });
  const box = row.getBoundingClientRect();
  const at = { x: box.left + 12, y: box.top + Math.min(box.height, 24) };
  if (row.dataset.session) void menu.open(row.dataset.session, at);
  else if (row.dataset.parked) menu.openParked(row.dataset.parked, at);
  if (action.release) passe.releaseKeys();
});

function show(next: Shown, shift = false) {
  settled = true;
  shown = selectChip(shown, next, shift);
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
    title: shownTitle[id],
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
  document.body.toggleAttribute("data-keyed", keyed);
  list.querySelectorAll(".digit").forEach((old) => old.remove());
  if (!keyed) {
    chips.keys({});
    return;
  }
  const assigned = passe.lineNav?.keys(navState()) ?? {};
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
type PlannedRow = { group: Shown; item: LineRow };

function sessionsIn(line: Line, bucket: Bucket): Session[] {
  return line.sessions.filter((s) => s.bucket === bucket);
}

function relaying(line: Line): Session[] {
  return sessionsIn(line, "needsYou").filter((s) => s.relay !== undefined);
}

function promptsUp(line: Line): Session[] {
  return sessionsIn(line, "needsYou").filter((s) => s.relay === undefined);
}

function wakesIn(line: Line, group: Shown): Parked[] {
  return line.scheduled.filter((one) => one.waitGroup === group);
}

function members(line: Line, which: Shown): LineRow[] {
  if (which === "working" || which === "idle" || which === "noWindow") return sessionsIn(line, which);
  if (which === "relay") return relaying(line);
  if (which === "promptUp") return promptsUp(line);
  if (which === "parked") return line.parked;
  if (which === "lost") return line.gone;
  if (which === "expos") return line.expos ?? [];
  return wakesIn(line, which);
}

function countOf(line: Line, which: Shown): number {
  return members(line, which).length;
}

function visibleGroups(): Shown[] {
  return filters.grouped && shown.size ? shownOrder.filter(group => shown.has(group)) : shownOrder;
}

function rowKey(item: LineRow): string {
  if ("key" in item) return `parked:${item.key}`;
  if ("seenAt" in item) return `lost:${item.sessionId}`;
  return `session:${item.sessionId}`;
}

function planRows(line: Line) {
  const visible = new Set(visibleGroups());
  const ordered = new Map<string, PlannedRow | undefined>();
  for (const key of frozen ?? []) ordered.set(key, undefined);
  for (const group of frozen ? shownOrder : visible) {
    for (const item of members(line, group)) {
      const key = rowKey(item);
      if (ordered.has(key) || (visible.has(group) && filters.matches(item))) ordered.set(key, { group, item });
    }
  }
  return ordered;
}

function drawRow({ group, item }: PlannedRow, line: Line): HTMLElement {
  if ("key" in item) return group === "parked" ? parkedRow(item, line.scannedAt) : wakeRow(item, line.scannedAt);
  if ("seenAt" in item) return lostRow(item, line.scannedAt);
  return group === "expos" ? expoRow(item, line.scannedAt) : row(item, line.scannedAt);
}

function follow(line: Line) {
  if (line.loading || keyed || !filters.grouped) return;
  const first = shownOrder.find((one) => countOf(line, one) > 0) ?? "working";
  if (!settled || (shown.size === 1 && shown.has("relay") && !relaying(line).length)) shown = new Set([first]);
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
  last = line;
  if (takeWaitGroups(line)) frozen = null;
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
  for (const group of shownOrder) {
    const words = line.loading ? shownTitle[group] : `${shownTitle[group]} ${countOf(line, group)}`;
    chips.label(group, words, groupButtons(group).length > 0);
  }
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
  return shown.size === 1 ? nothingShown(group!) : "no sessions in these groups";
}

function placeSender(line: Line, plans: ReturnType<typeof planRows>, rows: Map<string, HTMLElement>): HTMLElement | undefined {
  const { sender, onScreen } = line;
  if (line.loading || !sender || !onScreen) return;
  const session = line.sessions.find(s => s.sessionId === onScreen.sessionId) ?? line.expos?.find(s => s.sessionId === onScreen.sessionId);
  if (!session) return unknownPlate(sender.label, onScreen.task);

  const key = rowKey(session);
  const group = plans.get(key)?.group;
  if (group && group === sender.inlineGroup && filters.grouped && shown.has(group)) {
    rows.get(key)!.setAttribute("data-screen", "");
    return;
  }
  return row(session, line.scannedAt, sender.label);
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
  if (line.loading) return shownOrder;
  return shownOrder.filter((one) => shown.has(one) || countOf(line, one) > 0);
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
  const what = span(session.expo?.task ?? session.named ?? session.worktree, "what");
  what.title = session.expo?.dir ?? session.cwd;
  const plugin = profile(session.agent);
  if (plugin?.badge && !session.driver && session.status !== "starting" && session.status !== "unseen") top.append(harnessMark(plugin));
  const maker = makerOf(session.model, session.provider, session.agent);
  if (maker) top.append(makerMark(maker));
  top.append(what);
  if (session.since !== undefined) top.append(span(ago(now - session.since), "age"));

  const meta = document.createElement("div");
  meta.className = "meta";
  if (session.repo) meta.append(span(session.repo, "repo"));
  if (session.named || session.expo?.task) meta.append(span(session.worktree, "tree"));
  if (session.pr) meta.append(pr(session));
  if (session.ticket) meta.append(ticket(session));
  if (session.context !== undefined) {
    const full = span(`${Math.round(session.context / 1000)}k`, "full");
    if (session.tooFull) full.classList.add("brim");
    meta.append(full);
  }
  const runs = rig(session.model, session.effort);
  if (runs) meta.append(span(runs, "rig"));
  if (session.first) meta.append(span("first", "first"));

  body.append(top);
  if (meta.children.length > 0) body.append(meta);
  if (session.workflow) {
    const w = session.workflow;
    const phase = `${w.name} · ${w.phase}`;
    body.append(span(w.status === "running" ? phase : `${phase} · ${w.status}`, "detail"));
    if (w.why) body.append(span(w.why, "words"));
  }
  const idle = session.bucket === "idle" && session.detail === idleDetail;
  const repeated = showing && session.relay && session.detail === relayDetail(session.relay.document);
  if (!idle && !repeated) body.append(span(session.detail, "detail"));
  if (showing) body.append(span(showing, "showing"));
  if (session.bucket === "noWindow") body.append(stray(session));

  el.append(body);
  if (!session.address) el.setAttribute("data-dead", "");
  el.addEventListener("click", () => {
    if (session.address) passe.focus(session.address);
  });
  el.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    void menu.open(session.sessionId, { x: e.clientX, y: e.clientY });
  });
  return el;
}

function pr(session: Session): HTMLElement {
  const el = span(`#${session.pr!.number}`, "pr ref link");
  el.title = session.pr!.url;
  el.addEventListener("click", (e) => {
    e.stopPropagation();
    passe.openPr(session.sessionId);
  });
  return el;
}

function parkedPr(one: Parked): HTMLElement {
  const el = span(`#${one.pr!.number}`, "pr ref link");
  el.title = one.pr!.url;
  el.addEventListener("click", (e) => {
    e.stopPropagation();
    passe.openParkedPr(one.key);
  });
  return el;
}

function ticket(session: Session): HTMLElement {
  const el = span(session.ticket!.key, "ticket ref link");
  el.title = session.ticket!.url;
  el.addEventListener("click", (e) => {
    e.stopPropagation();
    passe.openTicket(session.sessionId);
  });
  return el;
}

function parkedTicket(one: Parked): HTMLElement {
  const el = span(one.ticket!.key, "ticket ref link");
  el.title = one.ticket!.url;
  el.addEventListener("click", (e) => {
    e.stopPropagation();
    passe.openParkedTicket(one.key);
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
      const done = await passe.reviveStray(session.sessionId);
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
    const done = await passe.endStray(session.sessionId);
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
  top.append(span(one.worktree, "what"));
  if (one.parkedAt !== undefined) top.append(span(ago(now - one.parkedAt), "age"));
  body.append(top);

  const meta = document.createElement("div");
  meta.className = "meta";
  if (one.repo) meta.append(span(one.repo, "repo"));
  if (labelParked) meta.append(span("parked", "parked-state"));
  if (one.pr) meta.append(parkedPr(one));
  if (one.ticket) meta.append(parkedTicket(one));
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
    menu.openParked(one.key, { x: event.clientX, y: event.clientY });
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
    el.addEventListener("click", () => passe.askWake());
  }

  const body = parkedBody(one, now);
  body.append(span(one.waitText ?? "", "detail"));
  if (one.waitStalled) body.append(span(one.waitStalled, "stalled"));

  el.append(body);
  el.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    menu.openParked(one.key, { x: event.clientX, y: event.clientY });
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
  const what = span(expo.expo?.task ?? expo.worktree, "what");
  what.title = expo.expo?.dir ?? expo.cwd;
  top.append(what);
  if (expo.since !== undefined) top.append(span(ago(now - expo.since), "age"));
  body.append(top);
  body.append(span(expo.expo?.unrouted ? "not routed — see failed.md" : expo.detail, "detail"));
  el.append(body);

  if (!expo.address) el.setAttribute("data-dead", "");
  el.addEventListener("click", () => {
    if (expo.address) passe.focus(expo.address);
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
  top.append(span(gone.worktree, "what"));
  top.append(span(ago(now - gone.seenAt), "age"));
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
  back.addEventListener("click", () => passe.restore(gone.sessionId));
  const drop = span("forget", "action soft");
  drop.title = "Stop offering this one. The conversation stays on disk either way.";
  drop.addEventListener("click", () => passe.forget(gone.sessionId));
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
