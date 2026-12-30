import { pruneOf, type Prune } from "./keys.ts";
import { followTeardown } from "./progress.ts";
import { ago, tilde } from "./say.ts";
import { offerFix } from "./fix-line.ts";
import { pressesKey } from "./key-button.ts";

const field = document.getElementById("find") as HTMLInputElement;
const list = document.getElementById("list")!;
const panel = document.getElementById("panel")!;
const quiet = document.getElementById("quiet")!;
const total = document.getElementById("total")!;
const shownCount = document.getElementById("shown")!;
const trouble = document.getElementById("trouble")!;
offerFix(trouble, "Worktrees");
const scrim = document.getElementById("scrim")!;
const head = document.getElementById("head")!;
const act = document.getElementById("act") as HTMLButtonElement;
const all = document.getElementById("all") as HTMLButtonElement;
const move = document.getElementById("move")!;
const back = document.getElementById("back")!;

const drawn = 120;

const waiting = "reading every worktree on disk.";

const rule =
  "Each one is clean, has no session in it, and its branch has landed in its repo's main branch. " +
  "Each is read again just before it goes; one that changed stays, and the note under the list names it.";

let trees: Tree[] = [];
let loadState: "loading" | "ready" | "failed" = "loading";
let loads = 0;
let matched: Tree[] = [];
let terms: string[] = [];
let at = 0;
let asking: Tree | null = null;
let moved = false;
let lot: Tree[] | null = null;
let outcome = new Map<string, "gone" | "stayed">();
let going = false;
let stopping = false;
let goingPath: string | null = null;
let stepLine = "";
let batchSequence = 0;

passe.worktrees.onOpen(() => {
  loadState = "loading";
  if (!going) {
    asking = null;
    moved = false;
    lot = null;
  }
  field.value = "";
  refilter();
  field.focus();
  field.select();
  void load();
});

async function load(): Promise<void> {
  const opened = ++loads;
  let listed: Tree[];
  try {
    listed = await passe.worktrees.list();
  } catch {
    if (opened !== loads) return;
    loadState = "failed";
    refilter();
    showTrouble("Could not read the worktrees. Close and reopen Worktrees to try again.");
    return;
  }
  if (opened !== loads) return;
  trees = listed;
  loadState = "ready";
  refilter();
  void mark(opened);
}

async function mark(opened: number): Promise<void> {
  let marked: Tree[];
  try {
    marked = await passe.worktrees.landed();
  } catch {
    return;
  }
  if (opened !== loads) return;
  const byPath = new Map(marked.map((t) => [t.path, t] as const));
  trees = trees.map((t) => byPath.get(t.path) ?? t);
  const was = asking;
  if (was) asking = trees.find((t) => t.path === was.path) ?? was;
  refilterKeeping();
  if (lot && !going) askLot();
}

scrim.addEventListener("mousedown", () => passe.worktrees.close());
pressesKey(act, { key: "d", ctrlKey: true });
pressesKey(all, { key: "d", ctrlKey: true, shiftKey: true });

field.addEventListener("input", () => {
  if (asking || lot) return;
  refilter();
  hideTrouble();
});

document.addEventListener("keydown", (e) => {
  const key = pruneOf(e);
  if (key === "typing" && !asking && !lot) return;
  e.preventDefault();
  if (lot) return lotAnswered(key);
  if (asking) return answered(key);
  if (key === "cancel") return passe.worktrees.close();
  if (key === "tearDown") return ask(matched[at]);
  if (key === "finish") return askLot();
  land(at + (key === "down" ? 1 : -1));
});

function answered(key: Prune): void {
  if (key === "cancel") return going ? passe.worktrees.close() : leave();
  if (key === "tearDown") return void tearDown();
}

function lotAnswered(key: Prune): void {
  if (key === "cancel") return going ? passe.worktrees.close() : leaveLot();
  if (key === "finish") return going ? stop() : void finishLot();
}

function refilter(): void {
  terms = field.value.toLowerCase().split(/\s+/).filter(Boolean);
  matched = terms.length === 0 ? trees : trees.filter((t) => terms.every((term) => haystack(t).includes(term)));
  at = 0;
  render();
}

function haystack(t: Tree): string {
  return `${t.repo}/${t.name} ${t.branch ?? ""} ${t.path} ${stateWord(t)}`.toLowerCase();
}

function land(next: number): void {
  const to = Math.max(0, Math.min(matched.length - 1, drawn - 1, next));
  if (to === at) return;
  at = to;
  hideTrouble();
  render();
  const row = list.children[at];
  if (row instanceof HTMLElement) row.scrollIntoView({ block: "nearest" });
}

function ask(t: Tree | undefined): void {
  if (!t) return;
  asking = t;
  moved = false;
  hideTrouble();
  render();
}

function leave(): void {
  asking = null;
  moved = false;
  render();
  field.focus();
}

async function tearDown(): Promise<void> {
  const t = asking;
  if (!t || going) return;
  going = true;
  passe.worktrees.close(false);
  const stop = follow(t.path);
  let done: Pruned;
  try {
    done = await passe.worktrees.tearDown(t.path);
  } catch {
    done = { ok: false, why: "the teardown did not come back." };
  }
  stop();
  going = false;
  if ("changed" in done) {
    asking = done.changed;
    moved = true;
    trees = trees.map((one) => (one.path === t.path ? done.changed : one));
    refilterKeeping();
    return;
  }
  asking = null;
  moved = false;
  if (!done.ok) {
    render();
    const row = list.children[at];
    if (row instanceof HTMLElement) row.scrollIntoView({ block: "nearest" });
    showTrouble(done.why);
    field.focus();
    return;
  }
  trees = trees.filter((one) => one.path !== t.path);
  refilterKeeping();
  if (done.note) showTrouble(done.note);
  field.focus();
}

function askLot(): void {
  const finished = matched.filter((t) => t.finished);
  if (finished.length === 0) {
    lot = null;
    render();
    showTrouble(loadState === "loading" ? waiting : "nothing shown is finished.");
    return;
  }
  lot = finished;
  outcome = new Map();
  hideTrouble();
  render();
}

function leaveLot(): void {
  lot = null;
  render();
  field.focus();
}

function stop(): void {
  stopping = true;
  render();
}

async function finishLot(): Promise<void> {
  const batch = lot;
  if (!batch || going) return;
  going = true;
  passe.worktrees.close(false);
  stopping = false;
  outcome = new Map();
  const notes: string[] = [];
  const id = `batch-${Date.now()}-${++batchSequence}`;
  render();
  for (const t of batch) {
    if (stopping) break;
    const stop = follow(t.path, line => passe.worktrees.report({
      id, state: "running", title: "Cleaning up worktrees", target: `${t.repo} / ${t.name}`,
      detail: `${line} · ${outcome.size + 1} of ${batch.length}`,
    }));
    let done: Torn;
    try {
      done = await passe.worktrees.finish(t.path);
    } catch {
      done = { ok: false, why: "the teardown did not come back." };
    }
    stop();
    if (done.ok) {
      outcome.set(t.path, "gone");
      trees = trees.filter((one) => one.path !== t.path);
      if (done.note) notes.push(`${t.repo}/${t.name}: ${done.note}`);
    } else {
      outcome.set(t.path, "stayed");
      notes.push(`${t.repo}/${t.name} stayed: ${done.why}`);
    }
    render();
  }
  const stopped = outcome.size < batch.length;
  going = false;
  stopping = false;
  lot = null;
  refilterKeeping();
  field.focus();
  const detail = [summary(gone(), batch.length, stopped), ...notes].join("\n");
  showTrouble(detail);
  passe.worktrees.report({
    id, state: notes.length || stopped ? "attention" : "success",
    title: stopped ? "Cleanup stopped" : notes.length ? "Cleanup needs attention" : "Worktrees removed", detail,
  });
}

function follow(path: string, report: (line: string) => void = () => {}): () => void {
  goingPath = path;
  const stop = followTeardown((line) => {
    stepLine = line;
    report(line);
    render();
  });
  return () => {
    stop();
    goingPath = null;
    stepLine = "";
  };
}

function gone(): number {
  return [...outcome.values()].filter((one) => one === "gone").length;
}

function summary(went: number, of: number, stopped: boolean): string {
  const them = of === 1 ? "worktree" : "worktrees";
  if (went === of) return `${of} finished ${them} torn down.`;
  return `${went} of ${of} finished ${them} torn down${stopped ? " — stopped early" : ""}.`;
}

function refilterKeeping(): void {
  const was = at;
  refilter();
  at = Math.max(0, Math.min(matched.length - 1, drawn - 1, was));
  render();
}

function render(): void {
  const now = Date.now();
  const confirming = Boolean(asking || lot);
  total.textContent = counts();
  field.toggleAttribute("data-hidden", confirming);
  head.toggleAttribute("data-hidden", confirming);
  move.toggleAttribute("data-hidden", confirming || matched.length < 2);
  act.toggleAttribute("data-hidden", Boolean(lot) || (!asking && matched.length === 0));
  all.toggleAttribute("data-hidden", Boolean(asking) || (!lot && !matched.some((t) => t.finished)));

  if (lot) {
    list.setAttribute("data-hidden", "");
    quiet.setAttribute("data-hidden", "");
    panel.removeAttribute("data-hidden");
    panel.replaceChildren(...askedLot(lot));
    face(all, going ? stopping ? "Stopping after this one" : "Stop after this one" : "Tear them down", "⌃⇧D", going ? "soft" : "danger");
    all.disabled = stopping;
    back.replaceChildren(span(going ? "close — cleanup continues" : "back"), " ", kbd("esc"));
    shownCount.textContent = going ? `${gone()} of ${lot.length} torn down` : "";
    return;
  }

  if (asking) {
    list.setAttribute("data-hidden", "");
    quiet.setAttribute("data-hidden", "");
    panel.removeAttribute("data-hidden");
    panel.replaceChildren(...asked(asking));
    face(act, going ? "Tearing it down" : "Tear it down", "⌃D", "danger");
    act.disabled = going;
    back.replaceChildren(span(going ? "close — cleanup continues" : "back"), " ", kbd("esc"));
    shownCount.textContent = "";
    return;
  }

  panel.setAttribute("data-hidden", "");
  face(act, "Tear down…", "⌃D", "primary");
  face(all, "All finished…", "⌃⇧D", "soft");
  act.disabled = all.disabled = false;
  back.replaceChildren(span("close"), " ", kbd("esc"));

  const any = matched.length > 0;
  list.toggleAttribute("data-hidden", !any);
  quiet.toggleAttribute("data-hidden", any);
  if (!any) {
    quiet.textContent = loadState === "failed"
      ? "the worktrees are unavailable"
      : trees.length > 0 ? "nothing matches that"
      : loadState === "loading" ? waiting : "no worktrees";
    shownCount.textContent = "";
    return;
  }

  const showing = matched.slice(0, drawn);
  list.replaceChildren(...showing.map((t, i) => row(t, i === at, now)));
  shownCount.textContent = matched.length > showing.length
    ? `${showing.length} of ${matched.length} shown — narrow it`
    : matched.length < trees.length ? `${matched.length} shown` : "";
}

function face(button: HTMLButtonElement, words: string, key: string, look: "primary" | "soft" | "danger"): void {
  button.className = look === "soft" ? "button soft" : "button primary";
  if (look === "danger") button.dataset.claim = "danger";
  else delete button.dataset.claim;
  button.replaceChildren(span(words), " ", kbd(key));
}

function counts(): string {
  if (trees.length === 0) return "";
  const held = trees.filter((t) => t.session).length;
  const keeps = trees.filter((t) => t.dirty > 0 || t.unpushed > 0).length;
  const finished = trees.filter((t) => t.finished).length;
  const facts = [`${trees.length} worktrees`];
  if (held > 0) facts.push(`${held} with a session in them`);
  if (keeps > 0) facts.push(`${keeps} holding work`);
  if (finished > 0) facts.push(`${finished} finished`);
  return facts.join(" · ");
}

function row(t: Tree, on: boolean, now: number): HTMLElement {
  const el = document.createElement("div");
  el.className = "row";
  el.dataset.tree = t.path;
  if (on) el.setAttribute("data-on", "");
  el.addEventListener("click", () => land(matched.indexOf(t)));

  const title = document.createElement("div");
  title.className = "title";
  title.append(lit(`${t.repo}/${t.name}`));
  title.append(span(t.committedAt ? ago(now - t.committedAt) : "—", "age"));

  el.append(title, whereOf(t));
  if (on) el.append(block(tilde(t.path), "path"));
  return el;
}

function whereOf(t: Tree): HTMLElement {
  const where = document.createElement("div");
  where.className = "where";
  where.append(span(t.branch ?? "no branch"));
  const takes = losses(t);
  if (takes.length === 0) where.append(span(" · ", "sep"), span(stateWord(t), stateClass(t)));
  for (const one of takes) {
    where.append(span(" · ", "sep"), span(one.said, one.now ? "held" : "keeps"));
  }
  return where;
}

function stateWord(t: Tree): string {
  if (t.landed === "forgotten") return "forgotten";
  if (t.finished) return t.pr ? `finished #${t.pr}` : "finished";
  return "clean";
}

function stateClass(t: Tree): string {
  return t.landed === "forgotten" ? "forgotten" : t.finished ? "finished" : "clean";
}

function losses(t: Tree): { said: string; now?: boolean }[] {
  const out: { said: string; now?: boolean }[] = [];
  if (t.session) out.push({ said: "a session is in it", now: true });
  if (t.parked) out.push({ said: "a session is parked in it", now: true });
  if (t.dirty > 0) out.push({ said: `${t.dirty} changed` });
  if (t.unpushed > 0) out.push({ said: `${t.unpushed} unpushed` });
  return out;
}

function asked(t: Tree): Node[] {
  const out: Node[] = [];

  const asks = document.createElement("div");
  asks.className = "asks";
  asks.append(document.createTextNode("Tear down "));
  asks.append(span(`${t.repo}/${t.name}`, "tree"));
  asks.append(document.createTextNode("?"));
  out.push(asks);

  const takes = takenBy(t);
  if (takes.length > 0) {
    const loses = document.createElement("div");
    loses.className = "loses";
    for (const said of takes) loses.append(block(said, "warning"));
    out.push(loses);
  }

  out.push(block(tilde(t.path), "at"));

  if (goingPath === t.path && stepLine) out.push(block(stepLine, "step"));

  if (moved) {
    const notice = block("It changed while you were looking at it — this is what it says now.", "moved lined");
    notice.dataset.claim = "accent";
    out.push(notice);
  }
  return out;
}

function askedLot(batch: Tree[]): Node[] {
  const asks = document.createElement("div");
  asks.className = "asks";
  asks.append(document.createTextNode("Tear down "));
  asks.append(span(`${batch.length} finished ${batch.length === 1 ? "worktree" : "worktrees"}`, "tree"));
  asks.append(document.createTextNode("?"));

  const lines = document.createElement("div");
  lines.className = "lot";
  for (const t of batch) {
    const line = document.createElement("div");
    line.className = "line";
    line.append(document.createTextNode(`${t.repo}/${t.name} · ${t.branch ?? "no branch"}`));
    if (t.pr) line.append(span(` #${t.pr}`, "ref"));
    const went = outcome.get(t.path);
    if (went) line.setAttribute(`data-${went}`, "");
    if (goingPath === t.path && stepLine) {
      line.setAttribute("data-going", "");
      line.append(span(` — ${stepLine}`, "step"));
    }
    lines.append(line);
  }
  return [asks, block(rule, "rule"), lines];
}

function takenBy(t: Tree): string[] {
  const said: string[] = [];
  if (t.session) said.push("A session is running in it and will be killed.");
  if (t.parked) said.push("A parked session in it will be dropped.");
  if (t.dirty > 0) {
    said.push(`${t.dirty} changed ${t.dirty === 1 ? "file" : "files"} will be discarded.`);
  }
  if (t.unpushed > 0) {
    const named = t.branch ? `\`${t.branch}\`` : "It";
    said.push(`${named} has ${t.unpushed} ${t.unpushed === 1 ? "commit" : "commits"} not on origin.`);
  }
  return said;
}

function lit(text: string): HTMLElement {
  const el = document.createElement("span");
  el.className = "what";
  for (const part of split(text)) el.append(part.hit ? span(part.text, "hit") : document.createTextNode(part.text));
  return el;
}

function split(line: string): { text: string; hit: boolean }[] {
  const low = line.toLowerCase();
  const marks: boolean[] = new Array(line.length).fill(false);
  for (const t of terms) {
    for (let from = low.indexOf(t); from >= 0; from = low.indexOf(t, from + t.length)) {
      for (let i = from; i < from + t.length; i++) marks[i] = true;
    }
  }
  const out: { text: string; hit: boolean }[] = [];
  for (let i = 0; i < line.length; i++) {
    const last = out[out.length - 1];
    if (last && last.hit === marks[i]) last.text += line[i];
    else out.push({ text: line[i], hit: marks[i] });
  }
  return out;
}

function showTrouble(why: string): void {
  trouble.replaceChildren(...ticks(why));
  trouble.removeAttribute("data-hidden");
  field.focus();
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
  return made("span", text, className);
}

function block(text: string, className: string): HTMLElement {
  return made("div", text, className);
}

function kbd(text: string): HTMLElement {
  return made("kbd", text);
}

function made(tag: string, text: string, className?: string): HTMLElement {
  const el = document.createElement(tag);
  if (className) el.className = className;
  el.textContent = text;
  return el;
}
