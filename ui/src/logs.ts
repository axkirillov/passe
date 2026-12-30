import { configureModels } from "../../src/models.ts";
import { taskKeyOf } from "./keys.ts";
import { ago, tilde } from "./say.ts";
import { taskPage } from "./task-history.ts";
import { taskExcerpts } from "./task-excerpts.ts";
import { offerFix } from "./fix-line.ts";
import { artifactList } from "./artifact-list.ts";
import { tokenUsage } from "./token-usage.ts";
import { hitsOf, lit } from "./hits.ts";
import { taskSearch } from "./task-search.ts";
import { pressesKey } from "./key-button.ts";

const field = document.getElementById("find") as HTMLInputElement;
const list = document.getElementById("list")!;
const quiet = document.getElementById("quiet")!;
const total = document.getElementById("total")!;
const shownCount = document.getElementById("shown")!;
const trouble = document.getElementById("trouble")!;
offerFix(trouble, "Logs");
const scrim = document.getElementById("scrim")!;
const tabs = document.getElementById("tabs")!;
const status = document.getElementById("search-status")!;
const pages = document.getElementById("pages")!;
const previous = document.getElementById("previous") as HTMLButtonElement;
const next = document.getElementById("next") as HTMLButtonElement;
const openButton = document.getElementById("open") as HTMLButtonElement;

const shelves = ["all", "archived", "bin"] as const;
type Shelf = (typeof shelves)[number];

const drawn = 120;

const waiting = "Loading tasks…";

let books: Log[] = [];
let loadState: "loading" | "ready" | "failed" = "loading";
let matched: Log[] = [];
let terms: string[] = [];
let at = 0;
let search: ReturnType<typeof taskSearch> | undefined;
let preview: HTMLElement | null = null;
let opening = 0;
let mode: "tasks" | "artifacts" | "usage" = "tasks";
let shelf: Shelf = "all";
const history = taskPage(showTrouble, () => { hideTrouble(); label(); refilter(matched[at]); });
const files = artifactList(showTrouble, task => {
  const book = books.find((b) => b.id === task);
  if (book) void open(book);
  else showTrouble("That task has no log on disk, so it has no page.");
});
const usage = tokenUsage(showTrouble, task => {
  const book = books.find((b) => b.id === task.id);
  if (!book) return showTrouble("That task has no log on disk, so it has no page.");
  void open(book);
});

passe.logs.onOpen(({ task, mode: opened, catalog }) => {
  configureModels(catalog);
  opening++;
  search?.dispose();
  search = undefined;
  books = [];
  matched = [];
  history.reset();
  mode = opened;
  shelf = "all";
  label();
  loadState = "loading";
  status.textContent = "";
  pages.setAttribute("data-hidden", "");
  field.value = "";
  hideTrouble();
  files.reset();
  usage.reset();
  refilter();
  field.focus();
  field.select();
  if (mode === "usage") {
    const request = ++opening;
    void passe.logs.list().then(found => { if (request === opening) books = found; }, () => {});
    void usage.load();
    return;
  }
  if (mode === "artifacts") {
    const request = ++opening;
    const listed = passe.logs.list().then(found => {
      if (request === opening) books = found;
      return found;
    });
    void files.load(listed);
    return;
  }
  if (task) {
    void history.open({ id: task });
    label();
  } else void load(++opening);
});

passe.logs.onClose(() => {
  opening++;
  search?.dispose();
  search = undefined;
  history.reset();
  files.reset();
  usage.reset();
});

document.getElementById("refresh")!.addEventListener("click", () => {
  if (history.visible()) { hideTrouble(); return void history.retry(); }
  if (mode === "artifacts") { hideTrouble(); return void files.load(passe.logs.list(true)); }
  if (mode === "usage") { hideTrouble(); return void usage.load(); }
  search?.dispose();
  search = undefined;
  books = [];
  loadState = "loading";
  hideTrouble();
  refilter();
  void load(++opening, true);
});
document.getElementById("back")!.addEventListener("click", () => history.visible() ? passe.tasks.back() : passe.logs.close());
previous.addEventListener("click", () => land(Math.max(0, Math.floor(at / drawn) * drawn - drawn)));
next.addEventListener("click", () => land(Math.floor(at / drawn) * drawn + drawn));

function label(): void {
  const artifacts = mode === "artifacts";
  const counting = mode === "usage";
  document.getElementById("browser-label")!.textContent = artifacts ? "artifacts" : counting ? "token usage" : "tasks";
  field.toggleAttribute("data-hidden", counting || history.visible());
  document.getElementById("usage")!.toggleAttribute("data-hidden", !counting || history.visible());
  document.getElementById("card")!.toggleAttribute("data-wide", counting && !history.visible());
  field.placeholder = artifacts ? "Find a file by name, task or type, like .png" : "Find a task by heading, request or log text";
  field.setAttribute("aria-label", artifacts ? "Find a file" : "Find a task");
  openButton.className = history.visible() ? "button soft" : "button primary";
  if (history.visible() || counting) openButton.disabled = false;
  if (history.visible()) {
    for (const id of ["kind", "kind-key", "range-key", "done-key", "tab-key", "tabs", "search-status", "pages"]) document.getElementById(id)!.setAttribute("data-hidden", "");
    document.getElementById("side-hint")!.removeAttribute("data-hidden");
    document.getElementById("side-key")!.textContent = "⌃O";
    document.getElementById("side-does")!.textContent = "log";
    return;
  }
  document.getElementById("open-key")!.parentElement!.removeAttribute("data-hidden");
  document.getElementById("open-key")!.textContent = artifacts ? "open in reader" : "task history";
  document.getElementById("side-key")!.textContent = artifacts ? "⌃T" : "⌃O";
  document.getElementById("side-does")!.textContent = artifacts ? "task page" : "log";
  document.getElementById("kind-key")!.toggleAttribute("data-hidden", !artifacts);
  document.getElementById("tab-key")!.toggleAttribute("data-hidden", artifacts || counting);
  document.getElementById("range-key")!.toggleAttribute("data-hidden", !counting || history.visible());
  document.getElementById("done-key")!.toggleAttribute("data-hidden", !counting || history.visible());
  document.getElementById("side-hint")!.toggleAttribute("data-hidden", counting);
  if (counting) document.getElementById("open-key")!.textContent = "task page";
  tabs.toggleAttribute("data-hidden", artifacts || counting || history.visible());
  status.toggleAttribute("data-hidden", artifacts || counting || history.visible());
  pages.toggleAttribute("data-hidden", artifacts || counting || history.visible() || matched.length <= drawn);
  for (const tab of Array.from(tabs.querySelectorAll<HTMLElement>("[data-tab]"))) tab.toggleAttribute("data-on", tab.dataset.tab === shelf);
}

tabs.addEventListener("click", (e) => {
  const tab = (e.target as HTMLElement).closest<HTMLElement>("[data-tab]")?.dataset.tab as Shelf | undefined;
  if (tab) shelve(tab);
});

function shelve(to: Shelf): void {
  if (to === shelf) return;
  shelf = to;
  label();
  hideTrouble();
  refilter();
  field.focus();
}

async function load(request: number, refresh = false): Promise<void> {
  try {
    const found = await passe.logs.list(refresh);
    if (request !== opening) return;
    books = found;
    search = taskSearch(passe.logs, previewId => {
      if (request !== opening || history.visible()) return;
      if (previewId === undefined && field.value) refilter(matched[at]);
      else if (previewId === matched[at]?.id) updatePreview();
    });
    loadState = "ready";
  } catch (error) {
    if (request !== opening) return;
    loadState = "failed";
    showTrouble(`Could not load saved tasks. Refresh to retry. ${String(error)}`);
  }
  if (request === opening) refilter();
}

scrim.addEventListener("mousedown", () => passe.logs.close());
pressesKey(openButton, { key: "Enter" });

field.addEventListener("input", () => {
  if (mode === "artifacts") files.refilter();
  else refilter();
  hideTrouble();
});

document.addEventListener("keydown", (e) => {
  if (history.visible()) {
    history.key(e);
    return;
  }
  if (mode === "artifacts") return files.key(e);
  if (mode === "usage") return usage.key(e);
  if (e.key === "Tab" && !e.metaKey && !e.ctrlKey && !e.altKey) {
    e.preventDefault();
    return shelve(shelves[(shelves.indexOf(shelf) + (e.shiftKey ? -1 : 1) + shelves.length) % shelves.length]);
  }
  const move = taskKeyOf(e);
  if (move === "typing" || move === "forget") return;
  e.preventDefault();
  if (move === "cancel") return passe.logs.close();
  if (move === "restore") return void open(matched[at]);
  if (move === "log") return void openLog(matched[at]);
  land(at + (move === "down" ? 1 : -1));
});

function refilter(keep?: Log): void {
  terms = [...new Set(field.value.toLowerCase().split(/\s+/).filter(Boolean))];
  const shelved = onShelf();
  search?.search(terms);
  matched = terms.length === 0 ? shelved : shelved.filter(b => search?.matches(b));
  at = keep ? Math.max(0, matched.indexOf(keep)) : 0;
  render();
}

function onShelf(): Log[] {
  if (shelf === "archived") return books.filter((b) => b.archived);
  if (shelf === "bin") return books.filter((b) => b.binnedAt).sort((a, b) => b.binnedAt! - a.binnedAt!);
  return books;
}

function updatePreview(): void {
  if (history.visible() || mode !== "tasks") return;
  preview?.remove();
  const book = matched[at];
  const row = list.children[at % drawn];
  if (book && row) row.append(preview = excerpt(book));
}

function land(next: number): void {
  const to = Math.max(0, Math.min(matched.length - 1, next));
  if (to === at) return;
  if (Math.floor(to / drawn) !== Math.floor(at / drawn)) {
    at = to;
    render();
    list.scrollTop = 0;
    return;
  }
  list.children[at % drawn]?.removeAttribute("data-on");
  preview?.remove();
  preview = null;
  at = to;
  hideTrouble();
  const row = list.children[at % drawn];
  if (row instanceof HTMLElement) {
    row.setAttribute("data-on", "");
    row.append(preview = excerpt(matched[at]));
    row.scrollIntoView({ block: "nearest" });
  }
}

function render(): void {
  if (history.visible()) return;
  label();
  if (mode === "artifacts") return files.render();
  if (mode === "usage") {
    list.setAttribute("data-hidden", "");
    quiet.setAttribute("data-hidden", "");
    return usage.render();
  }
  status.textContent = search?.status() ?? "";
  const now = Date.now();
  total.textContent = counts();

  const any = matched.length > 0;
  openButton.disabled = !any;
  list.toggleAttribute("data-hidden", !any);
  quiet.toggleAttribute("data-hidden", any);
  if (!any) {
    quiet.textContent = loadState === "failed"
      ? "saved logs are unavailable"
      : shelf === "archived" && !field.value ? "nothing is archived"
      : shelf === "bin" && !field.value ? "the bin is empty"
      : books.length > 0 ? search?.complete() || !terms.length ? "nothing matches that" : "No matches yet. Search is still incomplete."
      : loadState === "loading" ? waiting : "no saved logs";
    shownCount.textContent = "";
    list.replaceChildren();
    return;
  }

  const start = Math.floor(at / drawn) * drawn;
  const showing = matched.slice(start, start + drawn);
  preview = null;
  list.replaceChildren(...showing.map((b, i) => row(b, start + i === at, now)));
  previous.disabled = start === 0;
  next.disabled = start + drawn >= matched.length;
  shownCount.textContent = matched.length > showing.length
    ? `${start + 1}–${start + showing.length} of ${matched.length}`
    : `${matched.length} shown`;
}

function counts(): string {
  if (books.length === 0) return "";
  const held = books.filter((b) => b.session).length;
  const gone = books.filter((b) => b.gone || !b.cwd).length;
  const facts = [`${books.length} tasks`];
  if (held > 0) facts.push(`${held} with a session on them`);
  if (gone > 0) facts.push(`${gone} with no tree to open in`);
  return facts.join(" · ");
}

function row(b: Log, on: boolean, now: number): HTMLElement {
  const el = document.createElement("div");
  el.className = "row";
  if (on) el.setAttribute("data-on", "");
  el.dataset.task = b.id;
  el.addEventListener("click", () => { land(matched.indexOf(b)); void open(b); });

  const title = document.createElement("div");
  title.className = "title";
  title.append(lit(b.title ?? b.id, terms, b.title ? "what" : "what slug"));
  title.append(span(ago(now - b.writtenAt), "age"));

  el.append(title, whereOf(b));
  if (on) el.append(preview = excerpt(b));
  return el;
}

function whereOf(b: Log): HTMLElement {
  const where = document.createElement("div");
  where.className = "where";
  where.append(span(b.task ?? b.id));
  if (b.session) where.append(span(" · ", "sep"), span("a session is on it", "held"));
  else if (b.gone) where.append(span(" · ", "sep"), span("the tree it ran in is gone", "silent"));
  else if (!b.cwd) where.append(span(" · ", "sep"), span("no tree written down", "silent"));
  return where;
}

function excerpt(b: Log): HTMLElement {
  const el = document.createElement("div");
  el.className = "excerpt";
  const text = search?.text(b.id);
  const found = taskExcerpts(text?.text ?? "", search?.request(b.id) ?? "", terms);
  if (!text) { el.append(span("Loading preview…", "unwritten")); search?.preview(b.id); }
  else if (text.why) el.append(span("Preview unavailable. Refresh to retry.", "unwritten"));
  const labelSources = found.some(line => line.source === "request");
  let source: string | undefined;
  if (text && !text.why && found.length === 0) el.append(span("nothing written under the headings yet", "unwritten"));
  for (const line of found) {
    if (labelSources && source !== line.source) el.append(span(`match in ${line.source === "request" ? "Request" : "log"}`, "match-source"));
    el.append(wordsOf(line.text));
    source = line.source;
  }
  el.append(span(opensIn(b), "path"));
  return el;
}

function wordsOf(line: string): HTMLElement {
  const el = document.createElement("div");
  el.className = "words";
  for (const part of hitsOf(line, terms)) el.append(part.hit ? span(part.text, "hit") : document.createTextNode(part.text));
  return el;
}

function opensIn(b: Log): string {
  if (b.gone || !b.cwd) return "opens in ~ — the shell blocks in it will not run where it ran";
  return `opens in ${tilde(b.cwd)}`;
}

async function open(b: Log | undefined): Promise<void> {
  if (!b) return;
  hideTrouble();
  const pending = history.open(b);
  label();
  await pending;
}

async function openLog(b: Log | undefined): Promise<void> {
  if (!b) return;
  const done = await passe.logs.open(b.id);
  if (!done.drawn) showTrouble(done.why);
}

function showTrouble(why: string): void {
  trouble.replaceChildren(...ticks(why));
  trouble.removeAttribute("data-hidden");
  if (!history.visible()) field.focus();
}

function hideTrouble(): void {
  if (loadState !== "failed") trouble.setAttribute("data-hidden", "");
}

function ticks(said: string): Node[] {
  return said.split("`").map((part, i) => {
    if (i % 2 === 0) return document.createTextNode(part);
    const el = document.createElement("code");
    el.textContent = part;
    return el;
  });
}

function span(text: string, className?: string): HTMLElement {
  const el = document.createElement("span");
  if (className) el.className = className;
  el.textContent = text;
  return el;
}
