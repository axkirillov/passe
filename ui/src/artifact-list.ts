import { taskKeyOf } from "./keys.ts";
import { ago } from "./say.ts";
import { lit } from "./hits.ts";

const drawn = 200;

export function artifactList(error: (why: string) => void, openTask: (task: string) => void) {
  const field = document.getElementById("find") as HTMLInputElement;
  const list = document.getElementById("list")!;
  const quiet = document.getElementById("quiet")!;
  const total = document.getElementById("total")!;
  const shown = document.getElementById("shown")!;
  const kindLabel = document.getElementById("kind")!;
  const openButton = document.getElementById("open") as HTMLButtonElement;
  let files: TaskArtifact[] = [];
  let titles = new Map<string, string>();
  let state: "loading" | "ready" | "failed" = "loading";
  let matched: TaskArtifact[] = [];
  let terms: string[] = [];
  let kind: string | undefined;
  let at = 0;
  let opening = 0;

  function reset() {
    files = [];
    titles = new Map();
    state = "loading";
    matched = [];
    kind = undefined;
    at = 0;
  }

  async function load(books: Promise<Log[]>) {
    const request = ++opening;
    try {
      const [found, named] = await Promise.all([passe.artifacts.list(), books]);
      if (request !== opening) return;
      files = found;
      titles = new Map(named.map(book => [book.id, book.title ?? book.id]));
      state = "ready";
    } catch {
      if (request !== opening) return;
      state = "failed";
      error("Could not read the artifacts on disk. Close and reopen Artifacts to try again.");
    }
    refilter();
  }

  function refilter(keep?: TaskArtifact) {
    const query = queryOf(field.value);
    terms = [...query.words, ...query.types];
    matched = files.filter(file =>
      (kind === undefined || typeOf(file.name) === kind)
      && (query.types.length === 0 || query.types.includes(typeOf(file.name)))
      && query.words.every(word => haystack(file).includes(word)));
    at = keep ? Math.max(0, matched.slice(0, drawn).indexOf(keep)) : 0;
    render();
  }

  function haystack(file: TaskArtifact) {
    return `${file.name} ${file.task} ${titles.get(file.task) ?? ""}`.toLowerCase();
  }

  function cycle(step: 1 | -1) {
    const kinds: (string | undefined)[] = [undefined, ...typesOf(files)];
    kind = kinds[(kinds.indexOf(kind) + step + kinds.length) % kinds.length];
    refilter();
  }

  function render() {
    kindLabel.textContent = kind === undefined ? "" : kind || "no extension";
    kindLabel.toggleAttribute("data-hidden", kind === undefined);
    total.textContent = files.length ? `${files.length} files in ${new Set(files.map(file => file.task)).size} tasks` : "";
    const any = matched.length > 0;
    openButton.disabled = !any;
    list.toggleAttribute("data-hidden", !any);
    quiet.toggleAttribute("data-hidden", any);
    if (!any) {
      quiet.textContent = state === "failed" ? "the artifacts are unavailable"
        : files.length > 0 ? (kind === undefined ? "nothing matches that" : `no ${kind || "file without an extension"} matches that`)
        : state === "loading" ? "reading every task's artifacts." : "no task has kept a file yet";
      shown.textContent = "";
      return;
    }
    const now = Date.now();
    const showing = matched.slice(0, drawn);
    list.replaceChildren(...showing.map((file, i) => row(file, i === at, now)));
    shown.textContent = matched.length > showing.length
      ? `${showing.length} of ${matched.length} shown — narrow it`
      : `${matched.length} shown`;
  }

  function row(file: TaskArtifact, on: boolean, now: number) {
    const el = document.createElement("div");
    el.className = "row";
    if (on) el.setAttribute("data-on", "");
    el.addEventListener("click", () => land(matched.indexOf(file)));
    el.addEventListener("dblclick", () => void open(file));
    const title = document.createElement("div");
    title.className = "title";
    title.append(lit(file.name, terms, "what"), span(ago(now - file.writtenAt), "age"));
    const where = document.createElement("div");
    where.className = "where";
    where.append(lit(titles.get(file.task) ?? file.task, queryOf(field.value).words, "task"), span(" · ", "sep"), span(bytes(file.size), "silent"));
    el.append(title, where);
    return el;
  }

  function land(next: number) {
    const to = Math.max(0, Math.min(matched.length - 1, drawn - 1, next));
    if (to === at) return;
    at = to;
    render();
    const el = list.children[at];
    if (el instanceof HTMLElement) el.scrollIntoView({ block: "nearest" });
  }

  async function open(file: TaskArtifact | undefined) {
    if (!file) return;
    try {
      const done = await passe.artifacts.open(file.path);
      if (!done.drawn) error(done.why);
    } catch { error("Could not open that file. Try again."); }
  }

  function key(e: KeyboardEvent) {
    if (e.key === "Tab" && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      return cycle(e.shiftKey ? -1 : 1);
    }
    if (e.ctrlKey && !e.metaKey && !e.altKey && (e.code === "KeyT" || e.key.toLowerCase() === "t")) {
      e.preventDefault();
      const file = matched[at];
      if (file) openTask(file.task);
      return;
    }
    const move = taskKeyOf(e);
    if (move === "typing" || move === "forget" || move === "log") return;
    e.preventDefault();
    if (move === "cancel") return passe.logs.close();
    if (move === "restore") return void open(matched[at]);
    land(at + (move === "down" ? 1 : -1));
  }

  return { reset, load, refilter: () => refilter(), render, key };
}

export function typeOf(name: string) {
  const base = name.slice(name.lastIndexOf("/") + 1);
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot).toLowerCase() : "";
}

export function typesOf(files: readonly { name: string }[]) {
  const counts = new Map<string, number>();
  for (const file of files) counts.set(typeOf(file.name), (counts.get(typeOf(file.name)) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || Number(a[0] === "") - Number(b[0] === "") || a[0].localeCompare(b[0])).map(([type]) => type);
}

export function queryOf(text: string) {
  const all = text.toLowerCase().split(/\s+/).filter(Boolean);
  const types = all.filter(word => word.length > 1 && word.startsWith("."));
  return { words: all.filter(word => !types.includes(word)), types };
}

function bytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 ** 2).toFixed(1)} MB`;
}

function span(text: string, className?: string) {
  const el = document.createElement("span");
  if (className) el.className = className;
  el.textContent = text;
  return el;
}
