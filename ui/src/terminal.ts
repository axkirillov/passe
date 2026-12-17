import { Terminal, type IBuffer, type IMarker } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";

import { followTheme, terminalTheme } from "./colour-theme.ts";

const host = (window as unknown as { terminalHost: {
  ready(cols: number, rows: number): void;
  input(data: string): void;
  resize(cols: number, rows: number): void;
  close(): void;
  take(text: string): void;
  onData(fn: (data: string) => void): void;
  onExit(fn: (code: number) => void): void;
  onError(fn: (error: string) => void): void;
  onTitle(fn: (cwd: string) => void): void;
} }).terminalHost;

const term = new Terminal({
  fontFamily: '"Hack Nerd Font Mono", monospace', fontSize: 16,
  cursorStyle: "block", cursorBlink: false, scrollback: 10000,
  macOptionIsMeta: true, macOptionClickForcesSelection: true,
  theme: terminalTheme(),
});
followTheme(() => { term.options.theme = terminalTheme(); });
const fit = new FitAddon();
term.loadAddon(fit);
term.open(document.getElementById("terminal")!);
fit.fit();
let dead = false;
let marker: IMarker | undefined;
let prompt: string[] = [];
const notice = document.getElementById("notice")!;

function rows(buffer: IBuffer, from: number, to: number): string[] {
  return Array.from({ length: Math.max(0, to - from) }, (_, i) => buffer.getLine(from + i)?.translateToString(true) ?? "");
}
function input(data: string) {
  if (dead) {
    dead = false;
    term.reset();
    host.ready(term.cols, term.rows);
    return;
  }
  if (data.includes("\r")) {
    marker?.dispose();
    marker = term.registerMarker();
    const row = term.buffer.active.baseY + term.buffer.active.cursorY;
    prompt = rows(term.buffer.active, Math.max(0, row - 3), row);
  }
  host.input(data);
}
function take() {
  let text = term.getSelection();
  if (!text) {
    const buffer = term.buffer.active;
    const alternate = buffer.type === "alternate";
    const from = alternate ? 0 : marker && !marker.isDisposed ? marker.line : buffer.baseY;
    const to = alternate ? term.rows : buffer.baseY + buffer.cursorY;
    let lines = rows(buffer, from, Math.max(to, from + 1));
    if (!alternate) {
      for (let n = 1; n <= Math.min(prompt.length, lines.length); n++) {
        const tail = prompt.slice(-n);
        if (tail.every((line, i) => line.trim() && line === lines[lines.length - n + i])) {
          lines = lines.slice(0, -n);
          break;
        }
      }
    }
    text = lines.join("\n");
  }
  if (text.trim()) host.take(text);
}
term.onData(input);
term.attachCustomKeyEventHandler((event) => {
  if (event.type !== "keydown") return true;
  if (event.ctrlKey && !event.metaKey && !event.altKey && event.code === "KeyJ") {
    event.preventDefault();
    input("\r");
    return false;
  }
  if (event.metaKey && !event.ctrlKey && !event.altKey && event.key.toLowerCase() === "y") {
    event.preventDefault();
    take();
    return false;
  }
  return true;
});
host.onData((data) => term.write(data));
host.onExit((code) => {
  dead = true;
  notice.textContent = `Shell exited (${code}). Any key starts a new shell.`;
});
host.onError((error) => { dead = true; notice.textContent = error; });
host.onTitle((cwd) => { notice.textContent = cwd; });
document.getElementById("close")!.addEventListener("click", () => host.close());
document.getElementById("take")!.addEventListener("click", take);
new ResizeObserver(() => {
  if (document.documentElement.clientWidth < 2 || document.documentElement.clientHeight < 40) return;
  fit.fit();
  host.resize(term.cols, term.rows);
}).observe(document.getElementById("terminal")!);
host.ready(term.cols, term.rows);
term.focus();
