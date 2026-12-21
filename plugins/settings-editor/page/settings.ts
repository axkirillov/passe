import { defaultKeymap, history, historyKeymap, isolateHistory } from "@codemirror/commands";
import { json } from "@codemirror/lang-json";
import { yaml } from "@codemirror/lang-yaml";
import { EditorState, Facet, StateEffect, StateField, type Extension } from "@codemirror/state";
import { Decoration, drawSelection, EditorView, highlightSpecialChars, keymap, lineNumbers, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { getCM, Vim, vim } from "@replit/codemirror-vim";

import { codeHighlight, theme } from "../../../ui/src/theme.ts";
import { changes, edit, keyAt, restored, type Change } from "../editing.ts";
import { historyPanel, showHistory } from "./history.ts";

type Open = SettingsFile & { state: EditorState };

const nameEl = document.getElementById("name")!;
const renameEl = document.getElementById("rename")!;
const historyEl = document.getElementById("history")!;
const renameToEl = document.getElementById("rename-to") as HTMLInputElement;
const pathEl = document.getElementById("path")!;
const underEl = document.getElementById("under")!;
const modeEl = document.getElementById("mode")!;
const editsEl = document.getElementById("edits")!;
const countEl = document.getElementById("count")!;
const hintEl = document.getElementById("hint")!;
const noteEl = document.getElementById("note")!;
const saveEl = document.getElementById("save")!;
const closeEl = document.getElementById("close")!;
const helpEl = document.getElementById("help")!;
const helpCard = document.getElementById("help-card") as HTMLDialogElement;
const fieldsEl = document.getElementById("fields")!;
const overlayEl = document.getElementById("overlay")!;

const savedText = Facet.define<string, string>({ combine: (values) => values[0] ?? "" });
const setProblems = StateEffect.define<Problem[]>();

const stack: Open[] = [];
let shown: Open | null = null;
let busy = false;
let done = false;
let renaming: Open | null = null;
let renameBusy = false;
let checking = 0;
let checkTimer: number | undefined;

class ProblemWidget extends WidgetType {
  constructor(readonly text: string) {
    super();
  }
  eq(other: ProblemWidget) {
    return other.text === this.text;
  }
  toDOM() {
    const el = document.createElement("div");
    el.className = "cm-problem";
    el.textContent = this.text;
    return el;
  }
}

type Shown = { found: Problem[]; marks: DecorationSet };

const problemsField = StateField.define<Shown>({
  create: () => ({ found: [], marks: Decoration.none }),
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(setProblems)) return { found: effect.value, marks: problemMarks(tr.state, effect.value) };
    return tr.docChanged ? { found: value.found, marks: value.marks.map(tr.changes) } : value;
  },
  provide: (field) => EditorView.decorations.from(field, (shown) => shown.marks),
});

function problemMarks(state: EditorState, found: readonly Problem[]): DecorationSet {
  const placed = found
    .map((p) => {
      if (p.line === undefined) return { at: 0, side: -1, text: p.text };
      const line = state.doc.line(Math.min(Math.max(p.line, 1), state.doc.lines));
      return { at: line.to, side: 1, text: p.text };
    });
  return Decoration.set(placed.map((p) => Decoration.widget({ widget: new ProblemWidget(p.text), block: true, side: p.side }).range(p.at)), true);
}

const editedLine = Decoration.line({ class: "cm-edited" });
const goneLine = Decoration.line({ class: "cm-gone" });

const editMarks = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = editDecorations(view.state);
    }
    update(update: ViewUpdate) {
      if (update.docChanged) this.decorations = editDecorations(update.state);
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

function editsOf(state: EditorState): Change[] {
  return changes(state.facet(savedText), state.doc.toString());
}

function editDecorations(state: EditorState): DecorationSet {
  const marks = [];
  for (const change of editsOf(state)) {
    if (change.from === change.to) {
      marks.push(goneLine.range(state.doc.line(Math.min(change.from + 1, state.doc.lines)).from));
      continue;
    }
    for (let n = change.from + 1; n <= change.to; n++) marks.push(editedLine.range(state.doc.line(n).from));
  }
  return Decoration.set(marks, true);
}

const centred = EditorView.theme({
  ".cm-scroller": { paddingInline: "max(0px, calc((100% - 104ch) / 2))" },
  ".cm-edited": { color: "var(--white, #fff)", backgroundColor: "color-mix(in srgb, var(--working) 12%, transparent)", boxShadow: "inset 2px 0 var(--working)" },
  ".cm-edited span": { color: "var(--white, #fff)" },
  ".cm-gone": { boxShadow: "inset 0 2px color-mix(in srgb, var(--danger) 70%, transparent), inset 2px 0 var(--danger)" },
  ".cm-problem": { padding: "1px 0 3px 2ch", color: "var(--danger)", fontSize: "12px", whiteSpace: "pre-wrap" },
});

function stateOf(file: SettingsFile): EditorState {
  const extensions: Extension[] = [
    vim(),
    history(),
    lineNumbers(),
    drawSelection(),
    highlightSpecialChars(),
    EditorView.lineWrapping,
    file.lang === "json" ? json() : yaml(),
    codeHighlight,
    theme,
    centred,
    savedText.of(file.body),
    problemsField,
    editMarks,
    EditorView.updateListener.of((update) => {
      if (update.docChanged) scheduleCheck();
      if (update.docChanged || update.selectionSet || update.transactions.some((tr) => tr.effects.some((e) => e.is(setProblems)))) footer();
    }),
    keymap.of([...historyKeymap, ...defaultKeymap]),
  ];
  const state = EditorState.create({ doc: file.body, extensions });
  return file.problems?.length ? state.update({ effects: setProblems.of(file.problems) }).state : state;
}

const view = new EditorView({ parent: document.getElementById("editor")! });

function top(): Open | undefined {
  return stack[stack.length - 1];
}

function keep() {
  if (shown) shown.state = view.state;
}

function raise(file: Open) {
  historyPanel.close();
  keep();
  const at = stack.indexOf(file);
  if (at >= 0) stack.splice(at, 1);
  stack.push(file);
  draw();
}

function draw() {
  const file = top();
  if (!file) return;
  if (shown !== file) {
    view.setState(file.state);
    shown = file;
    showMode("normal");
    getCM(view)?.on("vim-mode-change", (e: { mode: string; subMode?: string }) => showMode(e.mode, e.subMode));
    note("");
  }
  if (renaming && renaming !== file) endRename();
  nameEl.textContent = file.title;
  nameEl.toggleAttribute("data-hidden", renaming === file);
  renameToEl.toggleAttribute("data-hidden", renaming !== file);
  renameEl.toggleAttribute("data-hidden", !offers(file, "rename") || renaming === file);
  historyEl.toggleAttribute("data-hidden", !offers(file, "history") || renaming === file);
  pathEl.textContent = file.path;
  const under = stack.slice(0, -1).reverse().map((f) => f.title);
  underEl.textContent = under.length ? `under it: ${under.join(", ")}` : "";
  footer();
  if (!busy) refocus();
}

function footer() {
  const file = top();
  if (!file) return;
  const edits = editsOf(view.state).length;
  editsEl.textContent = edits === 0 ? "no edits" : edits === 1 ? "1 edit" : `${edits} edits`;
  editsEl.toggleAttribute("data-some", edits > 0);
  const found = view.state.field(problemsField, false)?.found ?? [];
  countEl.textContent = found.length === 0 ? "" : found.length === 1 ? "1 problem" : `${found.length} problems`;
  const lines = view.state.doc.toString().split("\n");
  const key = keyAt(lines, view.state.doc.lineAt(view.state.selection.main.head).number - 1);
  const hint = key ? file.hints?.find((h) => h.key === key) : undefined;
  hintEl.replaceChildren();
  if (hint) {
    const name = document.createElement("span");
    name.className = "key";
    name.textContent = hint.key;
    hintEl.append(name, ` · ${hint.says}`);
  } else {
    hintEl.textContent = file.says;
  }
}

function note(text: string, tone: "" | "error" | "wait" = "") {
  noteEl.textContent = text;
  noteEl.dataset.tone = tone;
}

function offers(file: SettingsFile, action: string): boolean {
  return file.actions.some((a) => a.id === action);
}

function refocus() {
  if (historyPanel.open || helpCard.open) return;
  if (renaming) renameToEl.focus();
  else view.focus();
}

function scheduleCheck() {
  window.clearTimeout(checkTimer);
  checkTimer = window.setTimeout(() => void check(), 350);
}

async function check() {
  const file = top();
  if (!file || busy) return;
  const doc = view.state.doc;
  const asked = ++checking;
  let found: Problem[];
  try {
    found = (await passePage.invoke("check", { key: file.key, text: doc.toString() })) as Problem[];
  } catch {
    return;
  }
  if (asked !== checking || top() !== file || view.state.doc !== doc) return;
  view.dispatch({ effects: setProblems.of(found) });
  keep();
}

function openHistory() {
  const file = top();
  if (!file || !offers(file, "history") || busy || renaming || historyPanel.open) return;
  const original = view.state.doc;
  void showHistory(file, original.toString(), (text) => {
    if (top() !== file || view.state.doc !== original) return;
    view.dispatch({ changes: { from: 0, to: original.length, insert: text }, annotations: isolateHistory.of("full") });
    keep();
  });
}

function openHelp() {
  const file = top();
  if (!file || busy || helpCard.open) return;
  fieldsEl.replaceChildren(
    ...(file.hints ?? []).map((h) => {
      const row = document.createElement("div");
      const key = document.createElement("span");
      key.className = "key";
      key.textContent = h.key;
      const says = document.createElement("span");
      says.textContent = h.says;
      row.append(key, says);
      return row;
    }),
  );
  fieldsEl.parentElement!.toggleAttribute("data-hidden", !file.hints?.length);
  helpCard.showModal();
}

function restoreLines(first: number, last: number) {
  const file = top();
  if (!file || busy) return;
  const before = view.state.doc.toString();
  const back = restored(view.state.facet(savedText), before, first, last);
  const change = edit(before, back.text);
  if (!change) return note("Nothing to restore here: these lines are as saved.");
  view.dispatch({ changes: change, annotations: isolateHistory.of("full") });
  keep();
  note(back.count === 1 ? "Restored 1 change as saved. u undoes it." : `Restored ${back.count} changes as saved. u undoes it.`);
}

function startRename() {
  const file = top();
  if (!file || !offers(file, "rename") || busy) return;
  keep();
  renaming = file;
  renameToEl.value = file.name ?? "";
  draw();
  renameToEl.select();
}

function endRename() {
  renaming = null;
  renameBusy = false;
  draw();
}

async function commitRename() {
  const file = renaming;
  if (!file || !offers(file, "rename") || renameBusy || busy) return;
  const to = renameToEl.value.trim();
  if (to === file.name) return endRename();
  renameBusy = true;
  let renamed: RenamedFile;
  try {
    renamed = (await passePage.invoke("act", { key: file.key, action: "rename", input: to })) as RenamedFile;
  } catch (e) {
    renamed = { ok: false, why: `Passe did not answer: ${e instanceof Error ? e.message : String(e)}` };
  }
  renameBusy = false;
  if (renaming !== file) return;
  if (!renamed.ok) {
    endRename();
    return note(`Not renamed: ${renamed.why}`, "error");
  }
  Object.assign(file, { key: renamed.key, title: renamed.title, path: renamed.path, name: renamed.name });
  endRename();
  note(`Renamed to ${renamed.name}.`);
}

function showMode(mode: string, subMode?: string) {
  modeEl.textContent =
    mode === "visual" ? `VISUAL${subMode === "linewise" ? " LINE" : subMode === "blockwise" ? " BLOCK" : ""}` : mode.toUpperCase();
  modeEl.className = mode === "insert" ? "insert" : mode === "visual" ? "visual" : "";
}

function close(key: string) {
  keep();
  const at = stack.findIndex((f) => f.key === key);
  if (at < 0) return;
  const [gone] = stack.splice(at, 1);
  if (gone === shown) shown = null;
  if (gone === renaming) renaming = null;
  if (stack.length) return draw();
  passePage.send("close");
}

function finished(mark: string, title: string, path: string) {
  overlayEl.querySelector(".mark")!.textContent = mark;
  overlayEl.querySelector(".title")!.textContent = title;
  overlayEl.querySelector(".note")!.textContent = path;
  overlayEl.dataset.show = "";
}

async function save() {
  const file = top();
  if (!file || busy) return;
  keep();
  busy = true;
  window.clearTimeout(checkTimer);
  checking++;
  note("Checking…", "wait");
  let saved: Saved;
  try {
    saved = (await passePage.invoke("save", { key: file.key, text: file.state.doc.toString() })) as Saved;
  } catch (e) {
    saved = { ok: false, problems: [{ text: `Passe did not answer: ${e instanceof Error ? e.message : String(e)}` }] };
  }
  if (!saved.ok) {
    busy = false;
    if (top() === file) {
      view.dispatch({ effects: setProblems.of(saved.problems) });
      keep();
    } else {
      file.state = file.state.update({ effects: setProblems.of(saved.problems) }).state;
    }
    note("Not saved. Fix the problems shown under their lines, then save again.", "error");
    return refocus();
  }
  done = true;
  finished("✓", saved.unchanged ? "nothing changed" : "saved", file.path);
  window.setTimeout(() => {
    delete overlayEl.dataset.show;
    busy = false;
    done = false;
    note("");
    close(file.key);
  }, 600);
}

function quit() {
  const file = top();
  if (file && !busy) close(file.key);
}

Vim.defineEx("history", "hist", openHistory);
Vim.defineEx("help", "help", openHelp);
Vim.defineEx("restore", "res", (_cm: unknown, params: { line?: number; lineEnd?: number }) => {
  const here = view.state.doc.lineAt(view.state.selection.main.head).number - 1;
  const first = params.line ?? here;
  restoreLines(Math.min(first, params.lineEnd ?? first), Math.max(first, params.lineEnd ?? first));
});
Vim.defineEx("write", "w", () => void save());
Vim.defineEx("wq", "wq", () => void save());
Vim.defineEx("xit", "x", () => void save());
Vim.defineEx("quit", "q", () => quit());
Vim.defineAction("settingsSave", () => void save());
Vim.mapCommand("ZZ", "action", "settingsSave", {}, { context: "normal" });

window.addEventListener(
  "keydown",
  (e) => {
    if (busy || done) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (e.metaKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "s") {
      e.preventDefault();
      e.stopPropagation();
      void save();
    }
  },
  true,
);

window.addEventListener("focus", () => {
  if (!busy) refocus();
});

historyEl.addEventListener("click", openHistory);
historyPanel.addEventListener("close", refocus);
helpEl.addEventListener("click", openHelp);
helpCard.addEventListener("close", refocus);
saveEl.addEventListener("click", () => void save());
closeEl.addEventListener("click", quit);
renameEl.addEventListener("click", () => startRename());

renameToEl.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    void commitRename();
  } else if (e.key === "Escape") {
    e.preventDefault();
    endRename();
  }
});

renameToEl.addEventListener("blur", () => {
  if (renaming && !renameBusy && !busy && document.hasFocus()) endRename();
});

passePage.on("open", (data) => {
  const file = data as SettingsFile;
  const open = stack.find((f) => f.key === file.key);
  if (open) return raise(open);
  raise({ ...file, state: stateOf(file) });
});

Object.assign(window, {
  settingsTop() {
    if (historyPanel.open) return null;
    keep();
    const file = top();
    return file ? { key: file.key, text: file.state.doc.toString() } : null;
  },
});
