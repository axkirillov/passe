import { effortLabel, modelFor, models, type EffortId, type ModelPick } from "../../src/models.ts";
import { taskKeyOf } from "./keys.ts";
import { ago, clock, rig, tilde } from "./say.ts";
import { sections, taskRecord, type Section } from "./task-record.ts";
import { dollars, rigOf, tokenCount, tokensIn } from "./usage-sums.ts";

type Item = { el: HTMLElement; does: string; act: () => void; drop?: () => void };
type Session = TaskHistory["sessions"][number];
type Asking = { kind: "picking" | "reopening" | "forgetting"; key: string; row: HTMLElement; panel: HTMLElement; at: number };

const recentRequests = 5;
const recentArtifacts = 3;

export function taskPage(error: (why: string) => void, returning: () => void) {
  const detail = document.getElementById("task-detail")!;
  const field = document.getElementById("find")!;
  const list = document.getElementById("list")!;
  const quiet = document.getElementById("quiet")!;
  const tabs = document.getElementById("tabs")!;
  const sectionKey = document.getElementById("section-key")!;
  const total = document.getElementById("total")!;
  const shown = document.getElementById("shown")!;
  const openKey = document.getElementById("open-key")!;
  const closeKey = document.getElementById("close-key")!;
  const dropKey = document.getElementById("drop-key")!;
  const dropHint = document.getElementById("drop-key-hint")!;
  let visible = false;
  let generation = 0;
  let section: Section = "Conversations";
  let record: ReturnType<typeof taskRecord> | undefined;
  let items: Item[] = [];
  let at = 0;
  let current: Pick<Log, "id" | "title" | "task"> | null = null;
  let asking: Asking | null = null;
  let going = false;

  const reset = () => {
    generation++;
    visible = false;
    record = undefined;
    sectionKey.setAttribute("data-hidden", "");
    items = [];
    current = null;
    asking = null;
    going = false;
    dropHint.setAttribute("data-hidden", "");
    detail.setAttribute("data-hidden", "");
    field.removeAttribute("data-hidden");
    closeKey.textContent = "close";
  };
  passe.tasks.onBack(() => { reset(); returning(); field.focus(); });

  async function action(run: () => Promise<Read>) {
    const request = generation;
    try {
      const result = await run();
      if (request === generation && !result.drawn) error(result.why);
    } catch { if (request === generation) error("Could not open that task item. Try again."); }
  }

  function shownItems() {
    return items.filter(item => !item.el.closest("[data-hidden]"));
  }

  function land(next: number) {
    const shown = shownItems();
    if (!shown.length) return;
    at = Math.max(0, Math.min(shown.length - 1, next));
    const selected = shown[at];
    items.forEach(item => item.el.toggleAttribute("data-on", item === selected));
    openKey.parentElement!.removeAttribute("data-hidden");
    openKey.textContent = selected.does;
    selected.el.focus({ preventScroll: true });
    dropHint.toggleAttribute("data-hidden", !selected.drop);
    selected.el.scrollIntoView({ block: "nearest" });
  }

  function item(el: HTMLElement, does: string, act: () => void, drop?: () => void) {
    const entry: Item = { el, does, act, drop };
    items.push(entry);
    el.classList.add("row");
    el.tabIndex = -1;
    if (!(el instanceof HTMLButtonElement)) el.setAttribute("role", "button");
    el.addEventListener("click", () => {
      if (asking) return;
      const index = shownItems().indexOf(entry);
      if (index < 0) return;
      land(index);
      act();
    });
    return entry;
  }

  function selectSection(next: Section) {
    section = next;
    detail.querySelectorAll(".task-current").forEach(row => row.toggleAttribute("data-hidden", next === "Conversations"));
    return record!.select(next);
  }

  function choose(next: Section) {
    if (asking || !record) return;
    const panel = selectSection(next);
    const shown = shownItems();
    const first = shown.findIndex(entry => panel.contains(entry.el));
    if (first >= 0) return land(first);
    at = shown.length;
    items.forEach(entry => entry.el.removeAttribute("data-on"));
    dropHint.setAttribute("data-hidden", "");
    openKey.parentElement!.setAttribute("data-hidden", "");
    panel.focus();
  }

  function key(e: KeyboardEvent) {
    const onTab = e.target instanceof HTMLElement && e.target.getAttribute("role") === "tab";
    if (!e.metaKey && !e.ctrlKey && !e.altKey && (e.key === "Tab" || (onTab && ["ArrowLeft", "ArrowRight"].includes(e.key)))) {
      e.preventDefault();
      const step = e.shiftKey || e.key === "ArrowLeft" ? -1 : 1;
      return choose(sections[(sections.indexOf(section) + step + sections.length) % sections.length]);
    }
    const move = taskKeyOf(e);
    if (move === "typing") return;
    e.preventDefault();
    if (asking) return answer(move);
    if (move === "cancel") return passe.tasks.back();
    if (move === "log") return current ? void action(() => passe.tasks.log(current!.id)) : undefined;
    if (move === "restore") return shownItems()[at]?.act();
    if (move === "forget") return shownItems()[at]?.drop?.();
    land(at + (move === "down" ? 1 : -1));
  }

  function ask(kind: Asking["kind"], key: string, row: HTMLElement, named: string) {
    const panel = div("ask");
    if (kind !== "forgetting") {
      panel.append(text("div", `${kind === "picking" ? "restore" : "reopen"} ${named} on:`, "muted"));
      harnesses().forEach((pick, i) => {
        const choice = div("row choice");
        choice.append(text("span", modelFor(pick.model).label), text("span", effortLabel[pick.effort], "muted"));
        choice.addEventListener("click", e => { e.stopPropagation(); if (asking) { asking.at = i; void restore(); } });
        panel.append(choice);
      });
    } else {
      panel.append(text("div", `Forget ${named}? It cannot be restored after this.`, "doomed"));
    }
    row.after(panel);
    asking = { kind, key, row, panel, at: 0 };
    openKey.textContent = kind === "picking" ? "restore it" : kind === "reopening" ? "reopen it" : "cancel";
    dropHint.toggleAttribute("data-hidden", kind !== "forgetting");
    dropKey.textContent = kind === "forgetting" ? "forget it" : "forget";
    closeKey.textContent = "back";
    mark();
  }

  function mark() {
    if (!asking || asking.kind === "forgetting") return;
    const choices = Array.from(asking.panel.querySelectorAll<HTMLElement>(".choice"));
    choices.forEach((choice, i) => choice.toggleAttribute("data-on", i === asking!.at));
    choices[asking.at]?.scrollIntoView({ block: "nearest" });
  }

  function leave() {
    asking?.panel.remove();
    asking = null;
    dropKey.textContent = "forget";
    land(at);
  }

  function answer(move: ReturnType<typeof taskKeyOf>) {
    if (!asking || going) return;
    if (move === "cancel") return leave();
    if (asking.kind === "forgetting") {
      if (move === "forget") void forget();
      else if (move === "restore") leave();
      return;
    }
    if (move === "restore") return void restore();
    if (move === "up" || move === "down") {
      asking.at = Math.max(0, Math.min(harnesses().length - 1, asking.at + (move === "down" ? 1 : -1)));
      mark();
    }
  }

  async function restore() {
    const choice = asking && harnesses()[asking.at];
    if (!asking || !choice || going) return;
    const request = generation;
    going = true;
    asking.panel.append(text("div", asking.kind === "reopening" ? "Reopening…" : "Restoring…", "muted"));
    try {
      const done = asking.kind === "reopening"
        ? await passe.tasks.reopen(asking.key, choice)
        : await passe.tasks.restore(asking.key, choice);
      if (request !== generation) return;
      if (!done.ok) { leave(); error(done.why); }
    } catch {
      if (request !== generation) return;
      leave();
      error("The restore did not come back. Check the session's state before trying again.");
    } finally { if (request === generation) going = false; }
  }

  async function runConversationAction(run: () => Promise<Woken>, refreshTask = false) {
    if (asking || going) return;
    const request = generation;
    going = true;
    try {
      const done = await run();
      if (request !== generation) return;
      if (!done.ok) error(done.why);
      else if (refreshTask && current) await open(current, section);
    } catch {
      if (request === generation) error("Check the session's state before trying again. Passe did not confirm the action.");
    } finally { if (request === generation) going = false; }
  }

  async function forget() {
    if (!asking || going) return;
    const request = generation;
    going = true;
    asking.panel.append(text("div", "Forgetting…", "muted"));
    try {
      const done = await passe.tasks.forget(asking.key);
      if (request !== generation) return;
      leave();
      if (!done.ok) return error(done.why);
      going = false;
      const note = done.note;
      if (current) {
        const reopened = open(current);
        const page = generation;
        await reopened;
        if (page !== generation) return;
      }
      error(note);
    } catch {
      if (request !== generation) return;
      leave();
      error("The archived session could not be forgotten. Try again.");
    } finally { if (request === generation) going = false; }
  }

  function artifactShelf(artifacts: TaskHistory["artifacts"]) {
    const shelf = div("artifacts");
    const append = (artifact: TaskHistory["artifacts"][number]) => {
      const row = div("artifact");
      const line = div("line");
      line.append(text("span", artifact.folder ? `${artifact.name}/` : artifact.name, "artifact-name"), stamp(artifact.writtenAt));
      row.append(line, text("span", artifact.folder ? "folder" : bytes(artifact.size), "muted"));
      shelf.append(row);
      return item(row, "open in reader", () => void action(() => passe.tasks.artifact(artifact.name)));
    };
    artifacts.slice(0, recentArtifacts).forEach(append);
    if (artifacts.length <= recentArtifacts) return shelf;

    const button = document.createElement("button");
    button.type = "button";
    button.tabIndex = -1;
    button.className = "artifact-toggle action";
    button.textContent = `show all ${artifacts.length} artifacts ▸`;
    button.setAttribute("aria-expanded", "false");
    button.addEventListener("mousedown", e => e.preventDefault());
    shelf.append(button);
    let expanded = false;
    const older: Item[] = [];
    const toggle = item(button, "show all artifacts", () => {
      expanded = !expanded;
      older.forEach(entry => entry.el.toggleAttribute("data-hidden", !expanded));
      button.setAttribute("aria-expanded", String(expanded));
      button.textContent = expanded ? "show fewer artifacts ▾" : `show all ${artifacts.length} artifacts ▸`;
      toggle.does = expanded ? "show fewer artifacts" : "show all artifacts";
      land(shownItems().indexOf(toggle));
    });
    for (const artifact of artifacts.slice(recentArtifacts)) {
      const entry = append(artifact);
      entry.el.setAttribute("data-hidden", "");
      older.push(entry);
    }
    return shelf;
  }

  async function open(book: Pick<Log, "id" | "title" | "task">, initial: Section = "Conversations") {
    const id = book.id;
    const request = ++generation;
    visible = true;
    current = book;
    asking = null;
    going = false;
    items = [];
    field.setAttribute("data-hidden", "");
    list.setAttribute("data-hidden", "");
    quiet.setAttribute("data-hidden", "");
    tabs.setAttribute("data-hidden", "");
    record = undefined;
    sectionKey.setAttribute("data-hidden", "");
    openKey.parentElement!.removeAttribute("data-hidden");
    dropHint.setAttribute("data-hidden", "");
    closeKey.textContent = "back";
    openKey.textContent = "open log";
    shown.textContent = "";
    total.textContent = "Loading task…";
    detail.replaceChildren(text("div", book.title ?? id, "task-title"), text("p", "Loading this task's history…", "quiet"));
    detail.removeAttribute("data-hidden");
    try {
      const history = await passe.tasks.detail(id);
      if (request !== generation) return;
      if (!history) throw new Error("That task is unavailable. Refresh to try again.");
      book = history.log ?? book;
      current = book;
      const sessions = [...history.sessions].sort((a, b) => b.startedAt - a.startedAt || b.recordedAt - a.recordedAt);
      const first = sessions.filter(s => s.startedAt).at(-1);
      total.textContent = [first ? `started ${clock(first.startedAt)}` : "", plural(sessions.length, "conversation")].filter(Boolean).join(" · ");

      const head = div("task-head");
      const top = div("task-heading");
      const log = button("Open log", "action soft open-log");
      if (book.task) log.title = book.task;
      top.append(text("h1", book.title ?? id, "task-title"), log);
      head.append(top);
      const original = text("div", history.original?.trim() || "No original request was saved.", "task-original");
      head.append(original);
      detail.replaceChildren(head);
      item(log, "open log", () => void action(() => passe.tasks.log(id)));
      const names = sessionNames(sessions);
      let landing: Item | undefined;
      for (const session of sessions) {
        if (!session.schedule) continue;
        const row = div("task-schedule");
        const label = text("span", session.schedule.label, "schedule-label");
        const reason = div("schedule-reason");
        reason.id = `task-schedule-${items.length}`;
        reason.append(label, text("div", names.get(session)!, "muted"));
        const wake = button("Wake now", landing ? "button beside" : "button primary");
        const park = button("Park it", "button beside");
        wake.setAttribute("aria-describedby", reason.id);
        park.setAttribute("aria-describedby", reason.id);
        const controls = div("conversation-actions");
        controls.append(wake, park);
        row.append(reason, controls);
        detail.append(row);
        const wakeItem = item(wake, "Wake now", () => void runConversationAction(() => passe.tasks.wake(session.agent, session.sessionId)));
        landing ??= wakeItem;
        item(park, "Park it", () => void runConversationAction(() => passe.tasks.park(session.agent, session.sessionId), true));
      }
      if (!sessions.some(session => session.address || session.schedule || (session.archived && !session.binned)) && sessions.some(session => session.worktrees.length)) {
        const again = div("task-reopen lined");
        again.dataset.claim = "accent";
        again.append(text("span", "reopen this task", "reopen-title"), text("span", "a new session in its worktree, put back if it is gone", "muted"));
        detail.append(again);
        landing = item(again, "reopen", () => ask("reopening", id, again, book.title ?? id));
      }

      let preferred: Session | undefined;
      if (!landing && sessions.length) {
        const live = sessions.filter(session => session.address);
        const archived = sessions.filter(session => session.archived && !session.binned);
        const present = live.length ? live : archived.length ? archived : sessions.slice(0, 1);
        for (const session of present) {
          const row = div("task-current");
          row.toggleAttribute("data-live", !!session.address);
          const summary = div("schedule-reason");
          summary.append(text("span", stateOf(session), "state"), text("div", names.get(session)!, "muted"));
          row.append(summary);
          detail.append(row);
          const open = conversationAction(session, row);
          if (open) {
            preferred ??= session;
            const control = button(open.label, preferred === session ? "button primary" : "button beside");
            row.append(control);
            item(control, open.label, open.run);
          }
        }
      }

      if (history.workflow) {
        const workflow = history.workflow;
        detail.append(text("p", `${workflow.name} · ${workflow.phase} · ${workflow.status}${workflow.why ? ` — ${workflow.why}` : ""}`, "task-workflow"));
      }
      for (const warning of history.warnings) detail.append(text("p", warning, "warning"));

      record = taskRecord({ Conversations: sessions.length, Artifacts: history.artifacts.length, Requests: history.requests.length }, choose);
      const [conversations, artifacts, replies, usage] = record.panels;
      detail.append(record.tabs, ...record.panels);
      sectionKey.removeAttribute("data-hidden");
      if (!sessions.length) conversations.append(text("p", "No conversation recorded yet. New launches and handoffs will appear here.", "quiet"));
      artifacts.append(history.artifacts.length ? artifactShelf(history.artifacts) : text("p", "No artifacts saved for this task.", "quiet"));
      usage.append(history.tokens?.parts.length ? tokenShelf(history.tokens) : text("p", "No token usage recorded for this task.", "quiet"));
      const chain = div("chain");
      sessions.forEach((session, i) => {
        const below = sessions[i + 1];
        const row = div("conversation");
        const live = !!session.address;
        if (below && session.previous && sameConversation(session.previous, below)) row.classList.add("linked");
        const dot = text("span", live ? "●" : "○", live ? "dot live" : "dot");
        const body = div("body");
        body.append(text("span", stateOf(session), live ? "state live" : "state"), text("div", names.get(session)!, "muted"));
        const controls = div("conversation-actions");
        const when = session.startedAt ? stamp(session.startedAt, "started ") : text("span", "older record", "when");
        const more = div("more");
        more.id = `task-session-${i}`;
        more.setAttribute("data-hidden", "");
        more.append(text("div", `${session.agent} ${session.sessionId}`));
        const model = rig(session.model, session.effort);
        if (model) more.append(text("div", model));
        if (session.previous) more.append(text("div", `continues ${session.previous.agent}`));
        for (const path of session.worktrees) more.append(text("div", tilde(path)));
        for (const path of session.transcripts) more.append(text("div", tilde(path)));
        if (session.inferred) more.append(text("div", "Found from a live, parked or archived record."));
        row.append(dot, body, when, controls, more);
        chain.append(row);
        const open = conversationAction(session, row);
        const archived = session.archived;
        const forget = archived ? () => ask("forgetting", archived, row, treeName(session)) : undefined;
        if (open) {
          const control = button(open.label, session === preferred ? "button primary opens" : "action soft opens");
          controls.append(control);
          const entry = item(control, open.label, open.run, forget);
          if (session === preferred) landing = entry;
        }
        if (session.pr) {
          const pr = button(`#${session.pr.number}`, "action ref");
          controls.append(pr);
          item(pr, "open PR", () => passe.openPr(session.sessionId));
        }
        const toggle = button("Details", "action soft details-toggle");
        toggle.setAttribute("aria-controls", more.id);
        toggle.setAttribute("aria-expanded", "false");
        controls.append(toggle);
        const entry = item(toggle, "show details", () => {
          const expanded = !more.toggleAttribute("data-hidden");
          toggle.setAttribute("aria-expanded", String(expanded));
          toggle.textContent = expanded ? "Hide details" : "Details";
          entry.does = expanded ? "hide details" : "show details";
          openKey.textContent = entry.does;
        }, forget);
      });
      conversations.append(chain);

      const requests = [...history.requests].sort((a, b) => b.openedAt - a.openedAt);
      if (!requests.length) replies.append(text("p", "No requests recorded for this task.", "quiet"));
      const requestList = div("requests");
      const requestRow = (request: (typeof requests)[number]) => {
        const row = div("request");
        const line = div("line");
        line.append(text("span", request.title ?? request.document, "request-title"), stamp(request.openedAt));
        row.append(line, text("div", answerOf(request), "muted said"));
        requestList.append(row);
        item(row, "read request", () => void action(() => passe.tasks.read(request.id)));
      };
      requests.slice(0, recentRequests).forEach(requestRow);
      if (requests.length > recentRequests) {
        const rest = text("div", plural(requests.length - recentRequests, "earlier request"), "request earlier");
        requestList.append(rest);
        item(rest, "show all", () => {
          items = items.filter(entry => entry.el !== rest);
          rest.remove();
          requests.slice(recentRequests).forEach(requestRow);
          land(at);
        });
      }
      replies.append(requestList);
      if (requests.length) replies.append(text("p", "Requests are matched by worktree and conversation dates. Older tasks may miss some.", "muted footnote"));
      if (initial === "Conversations") {
        detail.scrollTop = 0;
        selectSection(initial);
        land(landing ? shownItems().indexOf(landing) : 0);
      } else choose(initial);
    } catch (reason) {
      if (request !== generation) return;
      total.textContent = "Task unavailable";
      detail.replaceChildren(text("div", book.title ?? id, "task-title"), text("p", "Could not load this task. Refresh to retry, or go back.", "quiet"));
      error(reason instanceof Error ? reason.message : "Could not load task history. Refresh to try again.");
    }
  }

  function conversationAction(session: Session, row: HTMLElement) {
    const archived = session.archived;
    if (archived && !session.binned) return { label: "restore", run: () => ask("picking", archived, row, treeName(session)) };
    if (session.address) return { label: "go to conversation", run: () => void action(() => passe.tasks.focus(session.agent, session.sessionId)) };
    if (session.openable) return { label: "open", run: () => void runConversationAction(() => passe.tasks.open(session.agent, session.sessionId)) };
  }

  return { reset, key, open, retry: () => current ? open(current, section) : undefined, visible: () => visible };
}

function tokenShelf(tokens: NonNullable<TaskHistory["tokens"]>) {
  const all = tokensIn(tokens.total);
  const shelf = div("tokens");
  const sum = div("line");
  sum.append(text("span", `${tokenCount(all)} tokens`, "token-total"),
    text("span", tokens.unpriced.length && tokens.cost === 0 ? "no price" : dollars(tokens.cost), "token-cost"));
  if (tokens.unpriced.length) sum.append(text("span", `no price for ${tokens.unpriced.join(", ")}`, "muted"));
  const split = tokens.total;
  shelf.append(sum, text("div", [
    `input ${tokenCount(split.input)}`,
    `output ${tokenCount(split.output)}`,
    `cache read ${tokenCount(split.cacheRead)}`,
    `cache write ${tokenCount(split.cacheWrite5m + split.cacheWrite1h)}`,
  ].join(" · "), "muted"));
  for (const part of tokens.parts) {
    const line = div("line token-part");
    line.append(text("span", rigOf(part)), text("span", part.agent, "muted"),
      text("span", tokenCount(tokensIn(part.tokens)), "when"), text("span", dollars(part.cost), "muted token-cost"));
    shelf.append(line);
  }
  return shelf;
}

function harnesses(): ModelPick[] {
  return models.flatMap(model => (model.efforts as readonly EffortId[]).map(effort => ({ model: model.id, effort })));
}

function stateOf(session: { state: string; address?: string }) {
  if (session.state === "earlier session") return "ended";
  return session.state;
}

function answerOf(request: { answer: { said?: string; unchanged?: boolean }; answeredAt?: number }) {
  const answer = request.answer;
  if (answer.said) return answer.said;
  if (answer.unchanged) return "accepted as sent";
  return request.answeredAt ? "answered with removals or non-text edits" : "not answered";
}

function sameConversation(left: { agent: string; sessionId: string }, right: { agent: string; sessionId: string }) {
  return left.agent === right.agent && left.sessionId === right.sessionId;
}

function bytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 ** 2).toFixed(1)} MB`;
}

function plural(n: number, word: string) {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

function treeName(session: Session) {
  return session.worktrees.at(-1)?.split("/").filter(Boolean).at(-1) ?? session.sessionId;
}

function sessionNames(sessions: Session[]) {
  const labels = sessions.map(session => `${session.agent} in ${treeName(session)}`);
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const label of labels) {
    if (seen.has(label)) repeated.add(label);
    seen.add(label);
  }
  return new Map(sessions.map((session, i) => [session, repeated.has(labels[i]) ? `${labels[i]} (${session.sessionId})` : labels[i]]));
}

function stamp(at: number, prefix = "") {
  const el = text("time", `${prefix}${ago(Date.now() - at)} ago`, "when") as HTMLTimeElement;
  el.dateTime = new Date(at).toISOString();
  el.title = clock(at);
  return el;
}

function button(words: string, className: string) {
  const el = document.createElement("button");
  el.type = "button";
  el.className = className;
  el.textContent = words;
  return el;
}

function div(className: string) {
  const el = document.createElement("div");
  el.className = className;
  return el;
}

function text(tag: string, words: string, className?: string) {
  const el = document.createElement(tag);
  el.textContent = words;
  if (className) el.className = className;
  return el;
}
