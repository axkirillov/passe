import { defaultKeymap, history, historyKeymap, isolateHistory } from "@codemirror/commands";
import { json } from "@codemirror/lang-json";
import { yaml } from "@codemirror/lang-yaml";
import { EditorState } from "@codemirror/state";
import { drawSelection, EditorView, highlightSpecialChars, keymap, lineNumbers } from "@codemirror/view";
import { getCM, Vim, vim } from "@replit/codemirror-vim";

import { codeHighlight, theme } from "../../../ui/src/theme.ts";
import { historyPanel, showHistory } from "./history.ts";

type Open = SettingsFile & { state: EditorState };

const nameEl = document.getElementById("name")!;
const renameEl = document.getElementById("rename")!;
const historyEl = document.getElementById("history")!;
const renameToEl = document.getElementById("rename-to") as HTMLInputElement;
const pathEl = document.getElementById("path")!;
const underEl = document.getElementById("under")!;
const saysEl = document.getElementById("says")!;
const modeEl = document.getElementById("mode")!;
const noteEl = document.getElementById("note")!;
const overlayEl = document.getElementById("overlay")!;
const listEl = overlayEl.querySelector("ul")!;

const stack: Open[] = [];
let shown: Open | null = null;
let popup: "busy" | "shown" | null = null;
let renaming: Open | null = null;
let renameBusy = false;
const view = new EditorView({ parent: document.getElementById("editor")! });

function stateOf(file: SettingsFile): EditorState {
  return EditorState.create({
    doc: file.body,
    extensions: [
      vim(),
      history(),
      lineNumbers(),
      drawSelection(),
      highlightSpecialChars(),
      EditorView.lineWrapping,
      file.lang === "json" ? json() : yaml(),
      codeHighlight,
      theme,
      keymap.of([...historyKeymap, ...defaultKeymap]),
    ],
  });
}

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
  }
  if (renaming && renaming !== file) endRename();
  nameEl.textContent = file.title;
  nameEl.toggleAttribute("data-hidden", renaming === file);
  renameToEl.toggleAttribute("data-hidden", renaming !== file);
  renameEl.toggleAttribute("data-hidden", !offers(file, "rename") || renaming === file);
  historyEl.toggleAttribute("data-hidden", !offers(file, "history") || renaming === file);
  pathEl.textContent = file.path;
  saysEl.textContent = file.says;
  const under = stack.slice(0, -1).reverse().map((f) => f.title);
  underEl.textContent = under.length ? `under it: ${under.join(", ")}` : "";
  if (!popup) refocus();
}

function offers(file: SettingsFile, action: string): boolean {
  return file.actions.some((a) => a.id === action);
}

function refocus() {
  if (historyPanel.open) return;
  if (renaming) renameToEl.focus();
  else view.focus();
}

function openHistory() {
  const file = top();
  if (!file || !offers(file, "history") || popup || renaming || historyPanel.open) return;
  const original = view.state.doc;
  void showHistory(file, original.toString(), (text) => {
    if (top() !== file || view.state.doc !== original) return;
    view.dispatch({ changes: { from: 0, to: original.length, insert: text }, annotations: isolateHistory.of("full") });
    keep();
  });
}

function startRename() {
  const file = top();
  if (!file || !offers(file, "rename") || popup) return;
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
  if (!file || !offers(file, "rename") || renameBusy || popup) return;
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
    popup = "shown";
    overlay({ mark: "!", title: `${file.title}: not renamed`, problems: [{ text: renamed.why }], tone: "error", note: "↵ or esc goes back." });
    return;
  }
  Object.assign(file, { key: renamed.key, title: renamed.title, path: renamed.path, name: renamed.name });
  endRename();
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
  hide();
  passePage.send("close");
}

function overlay(o: { mark: string; title: string; note: string; tone?: "ok" | "error" | "wait"; problems?: Problem[] }) {
  overlayEl.querySelector(".mark")!.textContent = o.mark;
  overlayEl.querySelector(".title")!.textContent = o.title;
  overlayEl.querySelector(".note")!.textContent = o.note;
  overlayEl.dataset.tone = o.tone ?? "ok";
  listEl.replaceChildren(
    ...(o.problems ?? []).map((p) => {
      const li = document.createElement("li");
      li.textContent = p.text;
      return li;
    }),
  );
  listEl.toggleAttribute("data-hidden", !o.problems?.length);
  overlayEl.dataset.show = "";
}

function hide() {
  popup = null;
  delete overlayEl.dataset.show;
  refocus();
}

function problems(file: Open, found: Problem[]) {
  popup = "shown";
  overlay({
    mark: "!",
    title: `${file.title}: not saved`,
    problems: found,
    tone: "error",
    note: "Fix these. ↵ or esc goes back.",
  });
}

async function save() {
  const file = top();
  if (!file || popup) return;
  keep();
  popup = "busy";
  overlay({ mark: "…", title: "checking…", note: file.path, tone: "wait" });
  let saved: Saved;
  try {
    saved = (await passePage.invoke("save", { key: file.key, text: file.state.doc.toString() })) as Saved;
  } catch (e) {
    saved = { ok: false, problems: [{ text: `Passe did not answer: ${e instanceof Error ? e.message : String(e)}` }] };
  }
  if (!saved.ok) return problems(file, saved.problems);
  overlay({ mark: "✓", title: saved.unchanged ? "nothing changed" : "saved", note: file.path });
  window.setTimeout(() => {
    popup = null;
    delete overlayEl.dataset.show;
    close(file.key);
  }, 600);
}

function quit() {
  const file = top();
  if (file && !popup) close(file.key);
}

Vim.defineEx("history", "hist", openHistory);
Vim.defineEx("write", "w", () => void save());
Vim.defineEx("wq", "wq", () => void save());
Vim.defineEx("xit", "x", () => void save());
Vim.defineEx("quit", "q", () => quit());
Vim.defineAction("settingsSave", () => void save());
Vim.mapCommand("ZZ", "action", "settingsSave", {}, { context: "normal" });

window.addEventListener(
  "keydown",
  (e) => {
    if (popup) {
      e.preventDefault();
      e.stopPropagation();
      if (popup === "shown" && (e.key === "Enter" || e.key === "Escape")) hide();
      return;
    }
  },
  true,
);

window.addEventListener("focus", () => {
  if (!popup) refocus();
});

historyEl.addEventListener("click", openHistory);
historyPanel.addEventListener("close", refocus);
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
  if (renaming && !renameBusy && !popup && document.hasFocus()) endRename();
});

passePage.on("open", (data) => {
  const file = data as SettingsFile;
  const open = stack.find((f) => f.key === file.key);
  if (open) return raise(open);
  const fresh: Open = { ...file, state: stateOf(file) };
  raise(fresh);
  if (file.problems?.length && !popup) problems(fresh, file.problems);
});

Object.assign(window, {
  settingsTop() {
    if (historyPanel.open) return null;
    keep();
    const file = top();
    return file ? { key: file.key, text: file.state.doc.toString() } : null;
  },
});
