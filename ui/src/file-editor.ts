import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { fileEditorTheme, followTheme } from "./colour-theme.ts";
import type { FileCandidate } from "../../src/linked-files.ts";

type State = { candidates: FileCandidate[]; selected?: string; running: boolean; error?: string };
const host = (window as unknown as { fileEditorHost: {
  ready(cols: number, rows: number): void;
  input(data: string): void;
  resize(cols: number, rows: number): void;
  choose(index: number): void;
  reveal(index?: number): void;
  back(): void;
  onData(fn: (data: string) => void): void;
  onState(fn: (state: State) => void): void;
} }).fileEditorHost;
const terminal = new Terminal({
  fontFamily: '"Hack Nerd Font Mono", monospace', fontSize: 16,
  cursorStyle: "block", cursorBlink: false, scrollback: 2000,
  macOptionIsMeta: true, macOptionClickForcesSelection: true,
  theme: fileEditorTheme(),
});
followTheme(() => { terminal.options.theme = fileEditorTheme(); });
const fit = new FitAddon();
terminal.loadAddon(fit);
terminal.open(document.getElementById("terminal")!);
fit.fit();
terminal.onData(data => host.input(data));
host.onData(data => terminal.write(data));
const choices = document.getElementById("choices")!;
const error = document.getElementById("error")!;
const filename = document.getElementById("filename")!;
const reveal = document.getElementById("reveal")!;
let chosen = false;
host.onState(state => {
  filename.textContent = state.selected ? `Opened: ${state.selected}` : "Choose a file";
  filename.title = filename.textContent;
  error.hidden = !state.error;
  error.textContent = state.error ?? "";
  reveal.hidden = !state.selected;
  choices.hidden = !!state.selected;
  if (!state.selected) {
    const heading = document.createElement("h1");
    heading.textContent = "Which file?";
    const explanation = document.createElement("p");
    explanation.textContent = "This reference matches different files in the worktree and document folder.";
    choices.replaceChildren(heading, explanation);
    state.candidates.forEach((candidate, index) => {
      const row = document.createElement("article");
      const label = document.createElement("strong");
      label.textContent = candidate.locations.join(" · ");
      const path = document.createElement("code");
      path.textContent = candidate.path;
      const controls = document.createElement("nav");
      const edit = document.createElement("button");
      edit.textContent = "Edit in Neovim";
      edit.disabled = !!candidate.problem;
      edit.addEventListener("click", () => host.choose(index));
      const show = document.createElement("button");
      show.textContent = "Reveal in Finder";
      show.addEventListener("click", () => host.reveal(index));
      controls.append(edit, show);
      row.append(label, path, controls);
      if (candidate.problem) {
        const problem = document.createElement("p");
        problem.textContent = candidate.problem;
        row.append(problem);
      }
      choices.append(row);
    });
    if (!chosen) choices.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }
  if (state.running && !chosen) { chosen = true; terminal.focus(); }
});
document.getElementById("back")!.addEventListener("click", () => { host.back(); terminal.focus(); });
reveal.addEventListener("click", () => host.reveal());
new ResizeObserver(() => {
  if (document.documentElement.clientWidth < 2 || document.documentElement.clientHeight < 100) return;
  fit.fit();
  host.resize(terminal.cols, terminal.rows);
}).observe(document.getElementById("terminal")!);
host.ready(terminal.cols, terminal.rows);
